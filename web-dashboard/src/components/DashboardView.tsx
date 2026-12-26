"use client";

import { type User as SupabaseUser } from "@supabase/supabase-js";
import {
  ArrowUpDown,
  Bookmark,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  Link2,
  List,
  Loader2,
  LogOut,
  RotateCw,
  Search,
  Star,
  User,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useFavorites } from "@/hooks/useFavorites";
import { loadWeeklyScheduleCache, syncWeeklySchedules } from "@/lib/anilist";
import { supabase } from "@/lib/supabase";
import { normalizeTitle } from "@/utils/mediaParser";
import { getSeasonFromDate } from "@/utils/season";
import {
  deriveWatchlistSchedule,
  getLocalDayKey,
  type ShowScheduleInfo,
  type WeeklyScheduleCacheEntry,
} from "@/utils/weeklySchedule";

export interface Show {
  id: string;
  show_name: string;
  latest_episode: number;
  total_episodes: number | string;
  updated_at: string;
}

type SortKey = "show_name" | "updated_at";
type SortDirection = "asc" | "desc";
type ViewMode = "weekly" | "all";

const getDynamicStatus = (latest: number, total: number | string) => {
  const totalNum = typeof total === "string" ? parseInt(total, 10) : total;

  if (!isNaN(totalNum) && totalNum > 0 && latest >= totalNum) {
    return {
      label: "Completed",
      color: "bg-emerald-50 text-emerald-600 border-emerald-200",
    };
  }

  return {
    label: "Watching",
    color: "bg-blue-50 text-blue-600 border-blue-200",
  };
};

const formatProgress = (latest: number, total: number | string) => {
  const totalNum = typeof total === "string" ? parseInt(total, 10) : total;
  if (!isNaN(totalNum) && totalNum > 0) {
    return `Ep ${latest} / ${totalNum}`;
  }
  return `Ep ${latest}`;
};

const formatLastWatched = (updatedAt: string) =>
  new Date(updatedAt).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });

interface DashboardViewProps {
  initialUid?: string;
  initialUserId?: string | null;
  initialProfileName?: string;
  initialShows?: Show[];
  initialError?: string | null;
}

export default function DashboardView({
  initialUid,
  initialUserId,
  initialProfileName = "",
  initialShows = [],
  initialError,
}: DashboardViewProps) {
  const router = useRouter();
  const uid = initialUid;
  const hasSsrProfile = initialUserId !== undefined || initialError !== undefined;

  const [loading, setLoading] = useState(
    Boolean(uid && !hasSsrProfile && initialShows.length === 0),
  );
  const [shows, setShows] = useState<Show[]>(initialShows);
  const [profileName, setProfileName] = useState(initialProfileName);
  const [error, setError] = useState<string | null>(initialError ?? null);
  const [searchInput, setSearchInput] = useState("");
  const [titleFilter, setTitleFilter] = useState("");

  const [sortKey, setSortKey] = useState<SortKey>("updated_at");
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc");
  const [viewMode, setViewMode] = useState<ViewMode>("all");

  const [isSavedBarOpen, setIsSavedBarOpen] = useState(true);
  const [currentUser, setCurrentUser] = useState<SupabaseUser | null>(null);
  const [loggedInName, setLoggedInName] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const [isNavigating, startTransition] = useTransition();
  const [pendingUid, setPendingUid] = useState<string | null>(null);
  const activePendingUid = isNavigating ? pendingUid : null;

  const [copiedLink, setCopiedLink] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Client-only schedule state (kept unhydrated on initial SSR paint for hydration safety)
  const [scheduleCache, setScheduleCache] = useState<
    Record<string, WeeklyScheduleCacheEntry>
  >({});
  const [scheduleHydrated, setScheduleHydrated] = useState(false);
  const [isRefreshingShows, setIsRefreshingShows] = useState(false);
  const [isSyncingSchedule, setIsSyncingSchedule] = useState(false);
  const isSyncingAll = isRefreshingShows || isSyncingSchedule;
  const [isOffline, setIsOffline] = useState(false);
  const [dayKey, setDayKey] = useState("");
  const [nowMs, setNowMs] = useState(0);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const lastRefreshNonceRef = useRef(0);
  const targetUserIdRef = useRef<string | null>(initialUserId ?? null);

  const {
    sortedAccounts,
    isCurrentFavorite,
    isLoaded,
    toggleFavorite,
    deleteSavedAccount,
  } = useFavorites(uid, profileName);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  // Hydrate weekly schedule cache & local calendar day strictly post-mount
  useEffect(() => {
    const cached = loadWeeklyScheduleCache();
    const now = Date.now();
    setScheduleCache(cached);
    setNowMs(now);
    setDayKey(getLocalDayKey(now));
    setScheduleHydrated(true);
  }, []);

  // Midnight rollover check on visibilitychange + 60s interval
  useEffect(() => {
    if (!scheduleHydrated) return;

    const checkDayRollover = () => {
      const now = Date.now();
      const currentKey = getLocalDayKey(now);
      setDayKey((prev) => {
        if (prev !== currentKey) {
          setNowMs(now);
          return currentKey;
        }
        return prev;
      });
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        checkDayRollover();
      }
    };

    const intervalId = setInterval(checkDayRollover, 60_000);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      clearInterval(intervalId);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [scheduleHydrated]);

  // Background AniList schedule sync via /api/anilist
  useEffect(() => {
    if (!scheduleHydrated || !uid || error) return;

    let cancelled = false;
    const forceRefresh = refreshNonce !== lastRefreshNonceRef.current;
    lastRefreshNonceRef.current = refreshNonce;

    if (shows.length === 0) {
      setIsSyncingSchedule(false);
      setIsOffline(false);
      return;
    }

    setIsSyncingSchedule(true);
    syncWeeklySchedules(shows, { forceRefresh })
      .then((res) => {
        if (cancelled) return;
        setScheduleCache(res.cache);
        setIsOffline(res.isOffline);
        setNowMs(Date.now());
      })
      .catch(() => {
        // Keep hydrated cache on unexpected errors
      })
      .finally(() => {
        if (!cancelled) {
          setIsSyncingSchedule(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [scheduleHydrated, uid, error, shows, dayKey, refreshNonce]);

  useEffect(() => {
    async function fetchActiveUser(sessionUser: SupabaseUser | null) {
      setCurrentUser(sessionUser);

      if (!sessionUser) {
        setLoggedInName(null);
        return;
      }

      try {
        const { data, error: profileErr } = await supabase
          .from("profiles")
          .select("username")
          .eq("id", sessionUser.id)
          .single();

        if (profileErr) {
          console.error(
            "Failed to fetch profile from profiles:",
            profileErr.message,
          );
          return;
        }

        if (data?.username) {
          setLoggedInName(data.username);
        }
      } catch (err) {
        console.error("Unexpected error fetching profile:", err);
      }
    }

    supabase.auth.getSession().then(({ data: { session } }) => {
      fetchActiveUser(session?.user || null);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      fetchActiveUser(session?.user || null);
    });

    return () => {
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    let isMounted = true;
    let channel: ReturnType<typeof supabase.channel> | null = null;

    const subscribeToShows = (targetUserId: string) => {
      const fetchShows = async () => {
        const { data: showsData, error: showsErr } = await supabase
          .from("active_shows")
          .select("id, show_name, latest_episode, total_episodes, updated_at")
          .eq("user_id", targetUserId)
          .eq("is_archived", false)
          .order("updated_at", { ascending: false });

        if (!showsErr && isMounted) {
          setShows((showsData as Show[]) || []);
        }
        return { showsData, showsErr };
      };

      try {
        const channelTopic = `shows-${targetUserId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        channel = supabase
          .channel(channelTopic)
          .on(
            "postgres_changes",
            {
              event: "*",
              schema: "public",
              table: "active_shows",
              filter: `user_id=eq.${targetUserId}`,
            },
            () => {
              if (isMounted) {
                fetchShows();
              }
            },
          )
          .subscribe();
      } catch (subErr) {
        console.warn("Realtime subscription failed to initialize:", subErr);
      }

      return fetchShows;
    };

    async function initDashboard() {
      targetUserIdRef.current = initialUserId ?? null;

      if (!uid) {
        if (isMounted) setLoading(false);
        return;
      }

      // Skip all client-mount queries when SSR already resolved an error
      if (initialError) {
        if (isMounted) setLoading(false);
        return;
      }

      // Skip redundant get_public_profile & active_shows fetches when SSR provided initialUserId
      if (initialUserId) {
        subscribeToShows(initialUserId);
        if (isMounted) setLoading(false);
        return;
      }

      if (isNaN(Number(uid))) {
        if (isMounted) {
          setError("Invalid Profile ID");
          setLoading(false);
        }
        return;
      }

      try {
        const { data: profileData, error: profileErr } = await supabase.rpc(
          "get_public_profile",
          { p_uid: parseInt(uid, 10) },
        );

        if (profileErr) throw profileErr;
        if (!profileData || profileData.length === 0) {
          if (isMounted) {
            setError("User not found");
            setLoading(false);
          }
          return;
        }

        const targetUserId = String(profileData[0].user_id);
        targetUserIdRef.current = targetUserId;
        if (isMounted) setProfileName(profileData[0].display_name);

        const fetchShows = subscribeToShows(targetUserId);
        const { showsErr } = await fetchShows();
        if (showsErr) throw showsErr;

        if (isMounted) {
          setLoading(false);
        }
      } catch (err: unknown) {
        if (isMounted) {
          const errorMessage =
            err instanceof Error
              ? err.message
              : err && typeof err === "object" && "message" in err
                ? String((err as { message?: unknown }).message)
                : typeof err === "string"
                  ? err
                  : "Failed to load dashboard data.";
          console.error("Dashboard load error:", err);
          setError(errorMessage);
          setLoading(false);
        }
      }
    }

    initDashboard();
    return () => {
      isMounted = false;
      if (channel) {
        supabase.removeChannel(channel);
        channel = null;
      }
    };
  }, [uid, initialUserId, initialError]);

  const handleLogout = async () => {
    await supabase.auth.signOut();
    setCurrentUser(null);
    setLoggedInName(null);
    setMenuOpen(false);
    router.push("/login");
  };

  const navigateToUid = (targetUid: string) => {
    const trimmed = targetUid.trim();
    if (!trimmed) return;
    if (trimmed === uid) return;
    setPendingUid(trimmed);
    startTransition(() => {
      router.push(`/u/${trimmed}`);
    });
  };

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = searchInput.trim();
    if (trimmed) {
      navigateToUid(trimmed);
      setSearchInput("");
    }
  };

  const handleCopyLink = async () => {
    try {
      const shareUrl = `${window.location.origin}/u/${uid}`;
      await navigator.clipboard.writeText(shareUrl);
      setCopiedLink(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => {
        setCopiedLink(false);
      }, 2000);
    } catch {
      // Ignore clipboard failures in restricted environments
    }
  };

  const handleManualRefresh = async () => {
    if (isSyncingAll || !uid || error) return;

    setIsRefreshingShows(true);
    try {
      let userId = targetUserIdRef.current;

      if (!userId && !isNaN(Number(uid))) {
        const { data: profileData, error: profileErr } = await supabase.rpc(
          "get_public_profile",
          { p_uid: parseInt(uid, 10) },
        );

        if (!profileErr && profileData && profileData.length > 0) {
          userId = String(profileData[0].user_id);
          targetUserIdRef.current = userId;
          setProfileName(profileData[0].display_name);
        }
      }

      if (userId) {
        const { data: showsData, error: showsErr } = await supabase
          .from("active_shows")
          .select("id, show_name, latest_episode, total_episodes, updated_at")
          .eq("user_id", userId)
          .eq("is_archived", false)
          .order("updated_at", { ascending: false });

        if (!showsErr) {
          setShows((showsData as Show[]) || []);
        }
      }
    } catch {
      // Preserve existing shows on network failure; still attempt schedule refresh
    } finally {
      setIsRefreshingShows(false);
      setRefreshNonce((prev) => prev + 1);
    }
  };

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDirection(sortDirection === "asc" ? "desc" : "asc");
    } else {
      setSortKey(key);
      setSortDirection(key === "show_name" ? "asc" : "desc");
    }
  };

  const filteredShows = useMemo(() => {
    const query = normalizeTitle(titleFilter);
    if (!query) return shows;
    return shows.filter((show) => normalizeTitle(show.show_name).includes(query));
  }, [shows, titleFilter]);

  const sortedShows = useMemo(() => {
    return [...filteredShows].sort((a, b) => {
      if (sortKey === "show_name") {
        const compare = a.show_name.localeCompare(b.show_name);
        return sortDirection === "asc" ? compare : -compare;
      }
      const dateA = new Date(a.updated_at).getTime();
      const dateB = new Date(b.updated_at).getTime();
      return sortDirection === "asc" ? dateA - dateB : dateB - dateA;
    });
  }, [filteredShows, sortKey, sortDirection]);

  const showsById = useMemo(() => {
    const map = new Map<string, Show>();
    for (const show of filteredShows) {
      map.set(show.id, show);
    }
    return map;
  }, [filteredShows]);

  const scheduleData = useMemo(() => {
    if (!scheduleHydrated) return null;
    return deriveWatchlistSchedule(
      filteredShows,
      scheduleCache,
      normalizeTitle,
      nowMs,
    );
  }, [scheduleHydrated, filteredShows, scheduleCache, nowMs]);

  const isCellPending = (show: Show) => {
    if (!scheduleHydrated) return true;
    const normKey = normalizeTitle(show.show_name);
    return isSyncingSchedule && Boolean(normKey) && !scheduleCache[normKey];
  };

  const renderNextEpisodeCell = (
    show: Show,
    scheduleInfo?: ShowScheduleInfo,
  ) => {
    if (isCellPending(show)) {
      return (
        <span className="inline-block h-4 w-20 rounded bg-slate-200 animate-pulse align-middle" />
      );
    }

    if (!scheduleInfo || scheduleInfo.nextEpisodeLabel === "—") {
      return <span className="text-slate-400">—</span>;
    }

    if (scheduleInfo.isAiredToday) {
      return (
        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
          {scheduleInfo.nextEpisodeLabel}
        </span>
      );
    }

    return (
      <span className="text-slate-700 font-medium">
        {scheduleInfo.nextEpisodeLabel}
      </span>
    );
  };

  const renderReleaseTimeCell = (
    show: Show,
    scheduleInfo?: ShowScheduleInfo,
  ) => {
    if (isCellPending(show)) {
      return (
        <span className="inline-block h-4 w-16 rounded bg-slate-200 animate-pulse align-middle" />
      );
    }

    if (!scheduleInfo || scheduleInfo.releaseTimeLabel === "—") {
      return <span className="text-slate-400">—</span>;
    }

    if (scheduleInfo.isSeasonEnded) {
      return (
        <span className="text-slate-400 font-medium">
          {scheduleInfo.releaseTimeLabel}
        </span>
      );
    }

    return (
      <span className="text-slate-700 font-medium">
        {scheduleInfo.releaseTimeLabel}
      </span>
    );
  };

  const renderShowRow = (
    show: Show,
    index: number,
    scheduleInfo?: ShowScheduleInfo,
  ) => {
    const statusUI = getDynamicStatus(show.latest_episode, show.total_episodes);
    return (
      <tr
        key={show.id}
        className="even:bg-slate-200/40 hover:bg-slate-100/70 transition-colors"
      >
        <td className="py-2.5 pl-8 pr-2 text-slate-400 font-semibold">
          {index + 1}
        </td>
        <td className="py-2.5 px-2 font-semibold text-slate-900 max-w-[320px] truncate">
          {show.show_name}
        </td>
        <td className="py-2.5 px-2 text-slate-700 font-medium text-center">
          {formatProgress(show.latest_episode, show.total_episodes)}
        </td>
        <td className="py-2.5 px-2 text-center">
          {renderNextEpisodeCell(show, scheduleInfo)}
        </td>
        <td className="py-2.5 px-2 text-center">
          {renderReleaseTimeCell(show, scheduleInfo)}
        </td>
        <td
          suppressHydrationWarning
          className="py-2.5 px-2 text-slate-500 text-center"
        >
          {formatLastWatched(show.updated_at)}
        </td>
        <td className="py-2.5 pl-2 pr-6 text-center">
          <span
            className={`inline-flex items-center px-3 py-1 rounded-full text-xs font-bold border ${statusUI.color}`}
          >
            {statusUI.label}
          </span>
        </td>
      </tr>
    );
  };

  const renderTableHeader = (sortable: boolean) => (
    <thead>
      <tr className="bg-slate-200/50 border-b border-slate-100 text-xs uppercase tracking-wider text-slate-500">
        <th className="py-3 pl-8 pr-2 font-semibold w-16">#</th>
        {sortable ? (
          <th
            onClick={() => handleSort("show_name")}
            className="py-3 px-2 font-semibold cursor-pointer select-none hover:text-slate-900 hover:bg-slate-100/50 transition-colors group"
          >
            <div className="flex items-center gap-2">
              Title
              {sortKey === "show_name" ? (
                <span className="flex items-center gap-0.5 text-slate-900 bg-slate-200/60 px-1.5 py-0.5 rounded text-[10px] tracking-widest font-bold uppercase">
                  {sortDirection === "asc" ? (
                    <>
                      <ChevronUp className="w-3 h-3" /> A-Z
                    </>
                  ) : (
                    <>
                      <ChevronDown className="w-3 h-3" /> Z-A
                    </>
                  )}
                </span>
              ) : (
                <ArrowUpDown className="w-3 h-3 text-slate-300 opacity-0 group-hover:opacity-100 transition-opacity" />
              )}
            </div>
          </th>
        ) : (
          <th className="py-3 px-2 font-semibold">Title</th>
        )}
        <th className="py-3 px-2 font-semibold text-center">Progress</th>
        <th className="py-3 px-2 font-semibold text-center">Next Episode</th>
        <th className="py-3 px-2 font-semibold text-center">Release Time</th>
        {sortable ? (
          <th
            onClick={() => handleSort("updated_at")}
            className="py-3 px-2 font-semibold text-center cursor-pointer select-none hover:text-slate-900 hover:bg-slate-100/50 transition-colors group"
          >
            <div className="flex items-center justify-center gap-2">
              Last Watched
              {sortKey === "updated_at" ? (
                <span className="flex items-center gap-0.5 text-slate-900 bg-slate-200/60 px-1.5 py-0.5 rounded text-[10px] tracking-widest font-bold uppercase">
                  {sortDirection === "desc" ? (
                    <>
                      <ChevronDown className="w-3 h-3" /> Newest
                    </>
                  ) : (
                    <>
                      <ChevronUp className="w-3 h-3" /> Oldest
                    </>
                  )}
                </span>
              ) : (
                <ArrowUpDown className="w-3 h-3 text-slate-300 opacity-0 group-hover:opacity-100 transition-opacity" />
              )}
            </div>
          </th>
        ) : (
          <th className="py-3 px-2 font-semibold text-center">Last Watched</th>
        )}
        <th className="py-3 pl-2 pr-6 font-semibold text-center">Status</th>
      </tr>
    </thead>
  );

  const renderUidSearchForm = () => (
    <form onSubmit={handleSearch} className="w-full relative">
      <input
        type="text"
        value={searchInput}
        onChange={(e) => setSearchInput(e.target.value)}
        placeholder="Enter 8-digit ID..."
        disabled={isNavigating}
        className="w-full px-5 py-4 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 font-medium focus:outline-none focus:border-slate-900 focus:ring-1 focus:ring-slate-900 transition-all pr-14 disabled:opacity-60"
      />
      <button
        type="submit"
        disabled={isNavigating}
        className="absolute right-2 top-1/2 -translate-y-1/2 p-2.5 bg-slate-900 text-white rounded-lg hover:bg-slate-800 transition-colors disabled:opacity-70"
        aria-label="Search watchlist"
      >
        {isNavigating ? (
          <Loader2 className="w-4 h-4 animate-spin" />
        ) : (
          <Search className="w-4 h-4" />
        )}
      </button>
    </form>
  );

  if (loading) {
    return (
      <div className="min-h-screen bg-[#FAFAFA] flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-slate-900" />
      </div>
    );
  }

  const latestTimestamp = shows.reduce((latest, show) => {
    const showTime = new Date(show.updated_at).getTime();
    return showTime > latest ? showTime : latest;
  }, 0);
  const seasonDate =
    latestTimestamp > 0 ? latestTimestamp : scheduleHydrated ? nowMs : 0;
  const seasonInfo = seasonDate > 0 ? getSeasonFromDate(seasonDate) : null;

  return (
    <div className="min-h-screen bg-[#FAFAFA] font-sans text-slate-800 flex flex-col">
      {/* Top Navigation */}
      <header className="bg-white border-b border-slate-200 px-8 py-2 flex items-center justify-between sticky top-0 z-40">
        <div className="flex items-center gap-2">
          <button
            onClick={() => router.push("/")}
            className="bg-slate-200/50 p-1 rounded-lg hover:bg-slate-200 transition-colors cursor-pointer"
          >
            <img
              src="/logo.png"
              alt="Ray Brook"
              className="w-10 h-10 object-contain"
            />
          </button>
          <span className="text-xl font-bold tracking-tight text-slate-900">
            Ray Brook
          </span>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={() => router.push("/")}
            className="p-2 rounded-full transition-colors border border-transparent hover:border-slate-200 hover:bg-slate-50 text-slate-600"
            title="Find a Watchlist"
          >
            <Search className="w-5 h-5" />
          </button>

          {isLoaded && sortedAccounts.length > 0 && (
            <button
              onClick={() => setIsSavedBarOpen(!isSavedBarOpen)}
              className={`p-2 rounded-full transition-colors border ${
                isSavedBarOpen
                  ? "bg-slate-200 border-slate-300 text-slate-900"
                  : "border-transparent hover:border-slate-200 hover:bg-slate-50 text-slate-600"
              }`}
              title="Toggle Saved Profiles"
            >
              <Bookmark className="w-5 h-5" />
            </button>
          )}

          <div className="relative" ref={menuRef}>
            <button
              onClick={() => setMenuOpen(!menuOpen)}
              className="flex items-center gap-2 hover:bg-slate-50 p-2 rounded-full transition-colors border border-transparent hover:border-slate-200"
            >
              <div className="w-9 h-9 bg-slate-100 rounded-full flex items-center justify-center border border-slate-200">
                <User className="w-5 h-5 text-slate-600" />
              </div>
            </button>

            {menuOpen && (
              <div className="absolute right-0 mt-2 w-48 bg-white rounded-xl shadow-lg border border-slate-100 py-2 z-50 animate-in fade-in slide-in-from-top-2">
                <div className="px-2 border-b border-slate-50 mb-1 pb-1">
                  {currentUser ? (
                    <button
                      onClick={() => router.push("/account")}
                      className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-slate-50 transition-colors"
                    >
                      <p className="text-sm font-bold text-slate-900 truncate">
                        {loggedInName || currentUser.email}
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Manage Account
                      </p>
                    </button>
                  ) : (
                    <div className="px-2 py-1.5">
                      <p className="text-sm font-bold text-slate-900 truncate">
                        Guest
                      </p>
                    </div>
                  )}
                </div>
                {currentUser ? (
                  <button
                    onClick={handleLogout}
                    className="w-full text-left px-4 py-2 text-sm text-red-600 hover:bg-red-50 flex items-center gap-2 transition-colors"
                  >
                    <LogOut className="w-4 h-4" /> Sign out
                  </button>
                ) : (
                  <button
                    onClick={() => router.push("/login")}
                    className="w-full text-left px-4 py-2 text-sm text-slate-900 hover:bg-slate-100 flex items-center gap-2 transition-colors"
                  >
                    <User className="w-4 h-4" /> Log in
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Favorites Ribbon */}
      {isLoaded && sortedAccounts.length > 0 && isSavedBarOpen && (
        <div className="bg-white border-b border-slate-200 px-8 py-2 flex gap-2 overflow-x-auto whitespace-nowrap scrollbar-hide shrink-0 shadow-sm z-30">
          <div className="flex items-center gap-2 text-slate-400 border-r border-slate-200 pr-4 mr-1">
            <Bookmark className="w-4 h-4" />
            <span className="text-xs font-bold uppercase tracking-wider">
              Saved
            </span>
          </div>
          {sortedAccounts.map((acc) => {
            const isChipPending = activePendingUid === acc.uid;
            return (
              <div
                key={acc.uid}
                onClick={() => navigateToUid(acc.uid)}
                className={`flex items-center gap-1 pl-3 pr-2 py-1.5 rounded-lg border cursor-pointer transition-colors ${
                  acc.uid === uid
                    ? "bg-slate-200 border-slate-300 text-slate-900"
                    : "bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100"
                }`}
              >
                {isChipPending && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-600 shrink-0" />
                )}
                <span
                  className={`text-sm font-medium ${
                    acc.isFavorite ? "text-yellow-500" : ""
                  }`}
                >
                  {acc.profileName}
                </span>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    deleteSavedAccount(e, acc.uid);
                  }}
                  className="p-0.5 rounded-full hover:bg-slate-300/50 text-slate-400 hover:text-slate-700 transition-colors ml-0.5"
                  aria-label={`Remove ${acc.profileName}`}
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col">
        {!uid ? (
          <main className="fixed inset-0 flex flex-col items-center justify-center px-4 z-10 pointer-events-none">
            <div className="pointer-events-auto bg-white p-10 rounded-3xl shadow-[0_2px_10px_-3px_rgba(0,0,0,0.05)] border border-slate-100 flex flex-col items-center max-w-md w-full text-center">
              <div className="w-16 h-16 bg-slate-100 text-slate-900 rounded-full flex items-center justify-center mb-6">
                <Search className="w-8 h-8" />
              </div>
              <h1 className="text-2xl font-bold text-slate-900 mb-2">
                Find a Watchlist
              </h1>
              <p className="text-slate-500 mb-8 text-sm">
                Enter an 8-digit Ray Brook profile ID to view their active
                series.
              </p>
              {renderUidSearchForm()}
            </div>
          </main>
        ) : error ? (
          <main className="fixed inset-0 flex flex-col items-center justify-center px-4 z-10 pointer-events-none">
            <div className="pointer-events-auto bg-white p-10 rounded-3xl shadow-[0_2px_10px_-3px_rgba(0,0,0,0.05)] border border-slate-100 flex flex-col items-center max-w-md w-full text-center">
              <div className="w-16 h-16 bg-slate-100 text-slate-900 rounded-full flex items-center justify-center mb-6">
                <Search className="w-8 h-8" />
              </div>
              <h1 className="text-2xl font-bold text-slate-900 mb-2">
                {error}
              </h1>
              <p className="text-slate-500 mb-8 text-sm">
                The profile you are looking for does not exist or the ID is
                invalid. Enter a valid 8-digit ID to view their watchlist.
              </p>
              {renderUidSearchForm()}
            </div>
          </main>
        ) : (
          <main className="max-w-[1750px] mx-auto px-8 py-4 w-full">
            {/* Header & Controls */}
            <div className="mb-4 flex flex-col lg:flex-row lg:items-end justify-between gap-4">
              <div className="flex items-center gap-3 flex-wrap">
                <div>
                  <h1 className="text-3xl font-bold text-slate-900">
                    {profileName}&apos;s Watchlist
                  </h1>
                  <div className="flex items-center gap-2.5 mt-0.5 flex-wrap">
                    <p className="text-slate-500 text-sm">
                      Tracking {shows.length} active series
                      {titleFilter.trim()
                        ? ` (${filteredShows.length} matching)`
                        : ""}
                    </p>
                    {isSyncingAll && (
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-full">
                        <Loader2 className="w-3 h-3 animate-spin" />
                        Syncing watchlist...
                      </span>
                    )}
                    {!isSyncingAll && isOffline && shows.length > 0 && (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
                        Offline · Cached schedule
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={toggleFavorite}
                    className={`p-2 rounded-xl border transition-colors ${
                      isCurrentFavorite
                        ? "bg-yellow-400 border-yellow-300 hover:bg-yellow-300"
                        : "bg-white border-slate-200 hover:bg-slate-50"
                    }`}
                    title={
                      isCurrentFavorite
                        ? "Remove from favorites"
                        : "Add to favorites"
                    }
                    aria-label={
                      isCurrentFavorite
                        ? "Remove from favorites"
                        : "Add to favorites"
                    }
                  >
                    <Star
                      className={`w-5 h-5 ${
                        isCurrentFavorite
                          ? "fill-white text-white"
                          : "text-slate-400"
                      }`}
                    />
                  </button>

                  <button
                    onClick={handleCopyLink}
                    className={`p-2 rounded-xl border transition-colors ${
                      copiedLink
                        ? "bg-emerald-50 border-emerald-200 text-emerald-600"
                        : "bg-white border-slate-200 hover:bg-slate-50 text-slate-400 hover:text-slate-700"
                    }`}
                    title={copiedLink ? "Link copied!" : "Copy watchlist link"}
                    aria-label="Copy watchlist link"
                  >
                    {copiedLink ? (
                      <Check className="w-5 h-5 text-emerald-600" />
                    ) : (
                      <Link2 className="w-5 h-5" />
                    )}
                  </button>

                  <button
                    onClick={handleManualRefresh}
                    disabled={isSyncingAll}
                    className="p-2 rounded-xl border bg-white border-slate-200 hover:bg-slate-50 text-slate-500 hover:text-slate-800 transition-colors disabled:opacity-50"
                    title="Refresh watchlist & schedule"
                    aria-label="Refresh watchlist & schedule"
                  >
                    <RotateCw
                      className={`w-5 h-5 ${
                        isSyncingAll ? "animate-spin" : ""
                      }`}
                    />
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-3 flex-wrap justify-start lg:justify-end">
                {/* Search titles */}
                <div className="relative w-64 sm:w-72">
                  <input
                    type="text"
                    value={titleFilter}
                    onChange={(e) => setTitleFilter(e.target.value)}
                    placeholder="Search titles..."
                    className="w-full pl-9 pr-8 py-2 text-sm bg-white border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-900 focus:ring-1 focus:ring-slate-900 transition-all shadow-sm"
                  />
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  {titleFilter ? (
                    <button
                      type="button"
                      onClick={() => setTitleFilter("")}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 rounded-full hover:bg-slate-100 transition-colors"
                      title="Clear search"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  ) : null}
                </div>

                {/* View Mode Toggle (All Shows | Weekly Schedule) */}
                <div
                  className="inline-flex items-center p-1 bg-slate-200/70 rounded-xl border border-slate-200"
                  role="tablist"
                  aria-label="Watchlist view mode"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={viewMode === "all"}
                    onClick={() => setViewMode("all")}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                      viewMode === "all"
                        ? "bg-white text-slate-900 shadow-sm"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <List className="w-3.5 h-3.5" />
                    All Shows
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={viewMode === "weekly"}
                    onClick={() => setViewMode("weekly")}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                      viewMode === "weekly"
                        ? "bg-white text-slate-900 shadow-sm"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <Calendar className="w-3.5 h-3.5" />
                    Weekly Schedule
                  </button>
                </div>

                {/* Seasonal Badge */}
                {seasonInfo && (
                  <div className="hidden sm:flex items-center gap-2 px-2 py-1">
                    <span
                      suppressHydrationWarning
                      className="text-3xl xl:text-4xl font-extrabold text-slate-900"
                    >
                      {seasonInfo.season} {seasonInfo.year}
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Empty States */}
            {shows.length === 0 ? (
              <div className="bg-white rounded-2xl shadow-[0_2px_10px_-3px_rgba(0,0,0,0.05)] border border-slate-100 p-12 text-center text-slate-500">
                No active shows are currently being tracked.
              </div>
            ) : filteredShows.length === 0 ? (
              <div className="bg-white rounded-2xl shadow-[0_2px_10px_-3px_rgba(0,0,0,0.05)] border border-slate-100 p-12 text-center text-slate-500">
                No shows found matching &ldquo;{titleFilter}&rdquo;.
              </div>
            ) : viewMode === "all" || !scheduleHydrated || !scheduleData ? (
              /* Flat Table (All Shows mode OR initial SSR paint before scheduleHydrated) */
              <div className="bg-white rounded-2xl shadow-[0_2px_10px_-3px_rgba(0,0,0,0.05)] border border-slate-100 overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse whitespace-nowrap">
                    {renderTableHeader(viewMode === "all")}
                    <tbody className="divide-y divide-slate-50 text-sm">
                      {sortedShows.map((show, index) =>
                        renderShowRow(
                          show,
                          index,
                          scheduleData?.scheduleByShowId[show.id],
                        ),
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              /* Weekly Schedule Mode (Day Groups + Other Active Series) */
              <div className="space-y-4">
                {scheduleData.dayGroups.map((group) => (
                  <section
                    key={group.dayOfWeek}
                    className="bg-white rounded-2xl shadow-[0_2px_10px_-3px_rgba(0,0,0,0.05)] border border-slate-100 overflow-hidden"
                  >
                    <div className="px-6 py-3 border-b border-slate-100 flex items-center justify-between">
                      {group.isToday ? (
                        <span className="inline-flex items-center bg-slate-900 text-white px-3 py-0.5 rounded-full text-xs font-bold">
                          {group.headerLabel}
                        </span>
                      ) : (
                        <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                          {group.headerLabel}
                        </h2>
                      )}
                      <span className="text-xs font-medium text-slate-400">
                        {group.items.length}{" "}
                        {group.items.length === 1 ? "show" : "shows"}
                      </span>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse whitespace-nowrap">
                        {renderTableHeader(false)}
                        <tbody className="divide-y divide-slate-50 text-sm">
                          {group.items.map((item, idx) => {
                            const show = showsById.get(item.showId);
                            if (!show) return null;
                            return renderShowRow(
                              show,
                              idx,
                              scheduleData.scheduleByShowId[show.id],
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </section>
                ))}

                {scheduleData.unscheduledShows.length > 0 && (
                  <section className="bg-white rounded-2xl shadow-[0_2px_10px_-3px_rgba(0,0,0,0.05)] border border-slate-100 overflow-hidden">
                    <div className="px-6 py-3 border-b border-slate-100 flex items-center justify-between gap-4">
                      <div>
                        <h2 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                          Other Active Series
                        </h2>
                        <p className="text-xs text-slate-400 mt-0.5">
                          Binge, completed, hiatus, or unscheduled series
                        </p>
                      </div>
                      <span className="text-xs font-medium text-slate-400 shrink-0">
                        {scheduleData.unscheduledShows.length}{" "}
                        {scheduleData.unscheduledShows.length === 1
                          ? "show"
                          : "shows"}
                      </span>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse whitespace-nowrap">
                        {renderTableHeader(false)}
                        <tbody className="divide-y divide-slate-50 text-sm">
                          {scheduleData.unscheduledShows.map((show, idx) =>
                            renderShowRow(
                              show,
                              idx,
                              scheduleData.scheduleByShowId[show.id],
                            ),
                          )}
                        </tbody>
                      </table>
                    </div>
                  </section>
                )}
              </div>
            )}
          </main>
        )}
      </div>
    </div>
  );
}
