"use client";

import {
  Loader2,
  ArrowLeft,
  ArrowUpDown,
  Copy,
  Check,
  User as UserIcon,
  LogOut,
  KeyRound,
  Code,
  Download,
  Upload,
  AlertTriangle,
  Settings,
  FileText,
  BookOpen,
  HelpCircle,
  Eye,
  EyeOff,
  RotateCw,
  Search,
  X,
  ExternalLink,
  Info,
  Pencil,
} from "lucide-react";
import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { type User as SupabaseUser } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import { sanitizeCsvField } from "@/utils/csv";
import { normalizeTitle } from "@/utils/mediaParser";
import HowToUseGuide from "@/components/HowToUseGuide";
import LibraryImportModal from "@/components/LibraryImportModal";
import LibraryMatchModal from "@/components/LibraryMatchModal";

type Tab = "settings" | "library" | "logs" | "how-to-use";

interface WatchLog {
  id: string;
  show_name: string;
  episode: number;
  created_at: string;
}

interface LibraryShow {
  id: string;
  show_name: string;
  latest_episode: number;
  total_episodes: number | null;
  metadata_checked_at?: string | null;
  media_format?: string | null;
  metadata_needs_review?: boolean | null;
  updated_at: string;
}

const LOGS_PAGE_SIZE = 25;
const LIBRARY_PAGE_SIZE = 1000;

function isMissingMetadataColumnError(
  err: { code?: string | null; message?: string | null } | null | undefined,
): boolean {
  if (!err) return false;
  return (
    err.code === "42703" ||
    /metadata_checked_at/i.test(err.message || "")
  );
}

export default function Account() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [isEditing, setIsEditing] = useState(false);

  const [exportingType, setExportingType] = useState<"library" | "logs" | null>(
    null
  );
  const [generatingKey, setGeneratingKey] = useState(false);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [matchingShow, setMatchingShow] = useState<LibraryShow | null>(null);

  const [currentUser, setCurrentUser] = useState<SupabaseUser | null>(null);
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [originalUsername, setOriginalUsername] = useState("");
  const [publicUid, setPublicUid] = useState("");
  const [apiKey, setApiKey] = useState("");

  const [activeTab, setActiveTab] = useState<Tab>("settings");

  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [copiedUid, setCopiedUid] = useState(false);
  const [copiedApi, setCopiedApi] = useState(false);
  const [showApiKey, setShowApiKey] = useState(false);

  // Logs tab state (lazy-loaded)
  const [logs, setLogs] = useState<WatchLog[]>([]);
  const [logsLoaded, setLogsLoaded] = useState(false);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsError, setLogsError] = useState<string | null>(null);
  const [logsSearch, setLogsSearch] = useState("");
  const [logsSort, setLogsSort] = useState<"newest" | "oldest">("newest");
  const [logsVisibleCount, setLogsVisibleCount] = useState(LOGS_PAGE_SIZE);

  // Library tab state (lazy-loaded)
  const [libraryItems, setLibraryItems] = useState<LibraryShow[]>([]);
  const [libraryLoaded, setLibraryLoaded] = useState(false);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [librarySearch, setLibrarySearch] = useState("");
  const [hasMetadataColumn, setHasMetadataColumn] = useState(true);
  const [showUnmatchedOnly, setShowUnmatchedOnly] = useState(false);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renameSaving, setRenameSaving] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);

  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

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
    async function loadProfile() {
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session?.user) {
        router.push("/login");
        return;
      }

      setCurrentUser(session.user);
      setEmail(session.user.email || "");

      const { data, error } = await supabase
        .from("profiles")
        .select("username, public_uid, api_key")
        .eq("id", session.user.id)
        .single();

      if (error) {
        setError("Failed to load profile data.");
      } else if (data) {
        setUsername(data.username || "");
        setOriginalUsername(data.username || "");
        setPublicUid(data.public_uid?.toString() || "");
        setApiKey(data.api_key || "");
      }
      setLoading(false);
    }

    loadProfile();
  }, [router]);

  const fetchLogs = useCallback(async (userId: string) => {
    setLogsLoading(true);
    setLogsError(null);

    const { data, error: fetchError } = await supabase
      .from("logs")
      .select("id, show_name, episode, created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(100);

    if (fetchError) {
      setLogsError("Failed to load watch logs.");
    } else {
      setLogs((data as WatchLog[]) || []);
      setLogsLoaded(true);
      setLogsVisibleCount(LOGS_PAGE_SIZE);
    }
    setLogsLoading(false);
  }, []);

  const fetchLibrary = useCallback(async (userId: string) => {
    setLibraryLoading(true);
    setLibraryError(null);

    try {
      const collected: LibraryShow[] = [];
      let includeMetadata = true;
      let includeFormat = true;
      let includeNeedsReview = true;
      let offset = 0;

      while (true) {
        const columns = [
          "id",
          "show_name",
          "latest_episode",
          "total_episodes",
          ...(includeMetadata ? ["metadata_checked_at"] : []),
          ...(includeFormat ? ["media_format"] : []),
          ...(includeNeedsReview ? ["metadata_needs_review"] : []),
          "updated_at",
        ].join(", ");

        const { data, error: fetchError } = await supabase
          .from("active_shows")
          .select(columns)
          .eq("user_id", userId)
          .eq("is_archived", true)
          .order("show_name", { ascending: true })
          .order("id", { ascending: true })
          .range(offset, offset + LIBRARY_PAGE_SIZE - 1);

        if (fetchError) {
          const msg = fetchError.message || "";
          if (includeNeedsReview && /metadata_needs_review/i.test(msg)) {
            includeNeedsReview = false;
            continue;
          }
          if (includeFormat && /media_format/i.test(msg)) {
            includeFormat = false;
            continue;
          }
          if (fetchError.code === "42703") {
            if (includeNeedsReview) {
              includeNeedsReview = false;
              continue;
            }
            if (includeFormat) {
              includeFormat = false;
              continue;
            }
          }
          if (includeMetadata && isMissingMetadataColumnError(fetchError)) {
            includeMetadata = false;
            continue;
          }
          setLibraryError("Failed to load your library.");
          setLibraryLoading(false);
          return;
        }

        const batch = ((data as unknown as LibraryShow[]) || []).map((row) => ({
          ...row,
          metadata_checked_at: includeMetadata ? row.metadata_checked_at : null,
          media_format: includeFormat ? row.media_format : null,
          metadata_needs_review: includeNeedsReview
            ? Boolean(row.metadata_needs_review)
            : false,
        }));
        collected.push(...batch);
        if (batch.length < LIBRARY_PAGE_SIZE) break;
        offset += LIBRARY_PAGE_SIZE;
      }

      setHasMetadataColumn(includeMetadata);
      setLibraryItems(collected);
      setLibraryLoaded(true);
    } catch {
      setLibraryError("Failed to load your library.");
    } finally {
      setLibraryLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!currentUser) return;
    if (activeTab === "logs" && !logsLoaded && !logsLoading && !logsError) {
      fetchLogs(currentUser.id);
    } else if (
      activeTab === "library" &&
      !libraryLoaded &&
      !libraryLoading &&
      !libraryError
    ) {
      fetchLibrary(currentUser.id);
    }
  }, [
    activeTab,
    currentUser,
    logsLoaded,
    logsLoading,
    logsError,
    libraryLoaded,
    libraryLoading,
    libraryError,
    fetchLogs,
    fetchLibrary,
  ]);

  const filteredAndSortedLogs = useMemo(() => {
    const query = normalizeTitle(logsSearch);
    const filtered = query
      ? logs.filter((entry) => normalizeTitle(entry.show_name).includes(query))
      : logs;

    if (logsSort === "oldest") {
      return [...filtered].reverse();
    }
    return filtered;
  }, [logs, logsSearch, logsSort]);

  const visibleLogs = useMemo(
    () => filteredAndSortedLogs.slice(0, logsVisibleCount),
    [filteredAndSortedLogs, logsVisibleCount]
  );

  const isRowUnmatched = useCallback(
    (item: LibraryShow) =>
      hasMetadataColumn &&
      item.total_episodes === null &&
      Boolean(item.metadata_checked_at),
    [hasMetadataColumn]
  );

  const isRowNeedsReview = useCallback(
    (item: LibraryShow) =>
      item.total_episodes !== null &&
      item.total_episodes > 0 &&
      Boolean(item.metadata_needs_review),
    []
  );

  const unmatchedCount = useMemo(
    () => libraryItems.filter(isRowUnmatched).length,
    [libraryItems, isRowUnmatched]
  );

  const needsReviewCount = useMemo(
    () => libraryItems.filter(isRowNeedsReview).length,
    [libraryItems, isRowNeedsReview]
  );

  const attentionCount = unmatchedCount + needsReviewCount;
  const effectiveAttentionOnly = showUnmatchedOnly && attentionCount > 0;

  const groupedLibrary = useMemo(() => {
    const query = normalizeTitle(librarySearch);
    const filtered = libraryItems.filter((item) => {
      if (
        effectiveAttentionOnly &&
        !isRowUnmatched(item) &&
        !isRowNeedsReview(item)
      ) {
        return false;
      }
      if (query && !normalizeTitle(item.show_name).includes(query)) {
        return false;
      }
      return true;
    });

    const groups = new Map<string, LibraryShow[]>();
    for (const item of filtered) {
      const firstChar = item.show_name.trim().charAt(0).toUpperCase();
      const letter = /^[A-Z]$/.test(firstChar) ? firstChar : "#";
      const existing = groups.get(letter);
      if (existing) {
        existing.push(item);
      } else {
        groups.set(letter, [item]);
      }
    }

    for (const items of groups.values()) {
      items.sort((a, b) => {
        const cmp = a.show_name.localeCompare(b.show_name);
        return cmp !== 0 ? cmp : a.id.localeCompare(b.id);
      });
    }

    return Array.from(groups.entries()).sort(([a], [b]) => {
      if (a === "#") return -1;
      if (b === "#") return 1;
      return a.localeCompare(b);
    });
  }, [
    libraryItems,
    librarySearch,
    effectiveAttentionOnly,
    isRowUnmatched,
    isRowNeedsReview,
  ]);

  const handleImportComplete = useCallback(
    (summary: {
      imported: number;
      skipped: number;
      missingMetadataColumn: boolean;
    }) => {
      setLibraryLoaded(false);
      setLibraryError(null);
      setError(null);
      const skippedPart =
        summary.skipped > 0 ? ` (${summary.skipped} skipped)` : "";
      const migrationNote = summary.missingMetadataColumn
        ? " Note: run the metadata_checked_at SQL migration to enable background episode enrichment."
        : "";
      setSuccess(
        `Imported ${summary.imported} series into your Library${skippedPart}.${migrationNote}`
      );
    },
    []
  );

  const handleMatchedShow = useCallback(
    (
      id: string,
      totalEpisodes: number,
      checkedAt: string,
      mediaFormat: string | null
    ) => {
      setLibraryItems((prev) => {
        const next = prev.map((row) =>
          row.id === id
            ? {
                ...row,
                total_episodes: totalEpisodes,
                latest_episode: totalEpisodes,
                metadata_checked_at: checkedAt,
                media_format: mediaFormat ?? row.media_format ?? null,
                metadata_needs_review: false,
              }
            : row
        );
        const remainingAttention = next.filter(
          (row) =>
            (hasMetadataColumn &&
              row.total_episodes === null &&
              Boolean(row.metadata_checked_at)) ||
            (row.total_episodes !== null &&
              row.total_episodes > 0 &&
              Boolean(row.metadata_needs_review))
        ).length;
        if (remainingAttention === 0) {
          setShowUnmatchedOnly(false);
        }
        return next;
      });
    },
    [hasMetadataColumn]
  );

  const handleConfirmMatch = useCallback(
    async (item: LibraryShow) => {
      if (!currentUser || confirmingId) return;
      setConfirmingId(item.id);
      setLibraryError(null);

      try {
        const { error: updateError } = await supabase
          .from("active_shows")
          .update({ metadata_needs_review: false })
          .eq("user_id", currentUser.id)
          .eq("id", item.id)
          .eq("is_archived", true);

        if (updateError) {
          throw new Error(updateError.message || "Failed to confirm match.");
        }

        setLibraryItems((prev) => {
          const next = prev.map((row) =>
            row.id === item.id ? { ...row, metadata_needs_review: false } : row
          );
          const remainingAttention = next.filter(
            (row) =>
              (hasMetadataColumn &&
                row.total_episodes === null &&
                Boolean(row.metadata_checked_at)) ||
              (row.total_episodes !== null &&
                row.total_episodes > 0 &&
                Boolean(row.metadata_needs_review))
          ).length;
          if (remainingAttention === 0) {
            setShowUnmatchedOnly(false);
          }
          return next;
        });
      } catch (err: unknown) {
        setLibraryError(
          err instanceof Error ? err.message : "Failed to confirm match."
        );
      } finally {
        setConfirmingId(null);
      }
    },
    [currentUser, confirmingId, hasMetadataColumn]
  );

  const startRenaming = useCallback((item: LibraryShow) => {
    setRenamingId(item.id);
    setRenameValue(item.show_name);
    setRenameError(null);
  }, []);

  const cancelRenaming = useCallback(() => {
    if (renameSaving) return;
    setRenamingId(null);
    setRenameValue("");
    setRenameError(null);
  }, [renameSaving]);

  const handleSaveRename = useCallback(
    async (item: LibraryShow) => {
      if (!currentUser || renameSaving) return;
      const trimmed = renameValue.trim();
      if (!trimmed) {
        setRenameError("Title cannot be empty.");
        return;
      }
      if (trimmed === item.show_name.trim()) {
        setRenamingId(null);
        setRenameValue("");
        setRenameError(null);
        return;
      }

      setRenameSaving(true);
      setRenameError(null);

      try {
        const targetNorm = normalizeTitle(trimmed);
        let offset = 0;

        while (true) {
          const { data: existingRows, error: checkError } = await supabase
            .from("active_shows")
            .select("id, show_name, is_archived")
            .eq("user_id", currentUser.id)
            .order("id", { ascending: true })
            .range(offset, offset + LIBRARY_PAGE_SIZE - 1);

          if (checkError) {
            throw new Error(
              checkError.message || "Failed to check for duplicate titles."
            );
          }

          const rows = existingRows || [];
          const duplicate = rows.find(
            (row) =>
              row.id !== item.id &&
              normalizeTitle(row.show_name) === targetNorm
          );
          if (duplicate) {
            setRenameError(
              `A title with this name already exists in your ${
                duplicate.is_archived ? "Library" : "Currently Watching"
              }.`
            );
            setRenameSaving(false);
            return;
          }

          if (rows.length < LIBRARY_PAGE_SIZE) break;
          offset += LIBRARY_PAGE_SIZE;
        }

        let updateRes = await supabase
          .from("active_shows")
          .update({ show_name: trimmed, metadata_checked_at: null })
          .eq("user_id", currentUser.id)
          .eq("id", item.id)
          .eq("is_archived", true);

        if (updateRes.error && isMissingMetadataColumnError(updateRes.error)) {
          updateRes = await supabase
            .from("active_shows")
            .update({ show_name: trimmed })
            .eq("user_id", currentUser.id)
            .eq("id", item.id)
            .eq("is_archived", true);
        }

        if (updateRes.error) {
          throw new Error(
            updateRes.error.message || "Failed to rename title."
          );
        }

        setLibraryItems((prev) => {
          const next = prev.map((row) =>
            row.id === item.id
              ? { ...row, show_name: trimmed, metadata_checked_at: null }
              : row
          );
          const remainingAttention = next.filter(
            (row) =>
              (hasMetadataColumn &&
                row.total_episodes === null &&
                Boolean(row.metadata_checked_at)) ||
              (row.total_episodes !== null &&
                row.total_episodes > 0 &&
                Boolean(row.metadata_needs_review))
          ).length;
          if (remainingAttention === 0) {
            setShowUnmatchedOnly(false);
          }
          return next;
        });

        setRenamingId(null);
        setRenameValue("");
        setRenameError(null);
      } catch (err: unknown) {
        setRenameError(
          err instanceof Error ? err.message : "Failed to rename title."
        );
      } finally {
        setRenameSaving(false);
      }
    },
    [currentUser, renameSaving, renameValue, hasMetadataColumn]
  );

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSuccess(null);

    if (!currentUser) return;

    const { error } = await supabase
      .from("profiles")
      .update({ username })
      .eq("id", currentUser.id);

    if (error) {
      setError(error.message);
    } else {
      setSuccess("Username updated successfully!");
      setOriginalUsername(username);
      setIsEditing(false);
    }
    setSaving(false);
  };

  const handleCancelEdit = () => {
    setUsername(originalUsername);
    setIsEditing(false);
    setError(null);
  };

  const handleLogout = async () => {
    await supabase.auth.signOut();
    router.push("/login");
  };

  const handleGenerateApiKey = async () => {
    if (!currentUser) return;
    setGeneratingKey(true);
    setError(null);
    setSuccess(null);

    const newKey = crypto.randomUUID();

    const { error } = await supabase
      .from("profiles")
      .update({ api_key: newKey })
      .eq("id", currentUser.id);

    if (error) {
      setError("Failed to generate API Key.");
    } else {
      setApiKey(newKey);
      setSuccess("New API Key generated successfully!");
    }
    setGeneratingKey(false);
  };

  const handleRegenerateApiKey = async () => {
    if (!currentUser) return;
    const confirmed = window.confirm(
      "Are you sure you want to regenerate your Extension API Key? Any browser extension using your current key will stop syncing until updated."
    );
    if (!confirmed) return;
    await handleGenerateApiKey();
  };

  const downloadCsvFile = (csvContent: string, fileName: string) => {
    const blob = new Blob(["\uFEFF" + csvContent], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const formatExportTimestamp = (iso: string) =>
    new Date(iso).toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    });

  const handleExportLibrary = async () => {
    if (!currentUser || exportingType) return;
    setExportingType("library");
    setError(null);
    setSuccess(null);

    try {
      const allLibrary: LibraryShow[] = [];
      let offset = 0;

      while (true) {
        const { data, error: fetchError } = await supabase
          .from("active_shows")
          .select("id, show_name, latest_episode, total_episodes, updated_at")
          .eq("user_id", currentUser.id)
          .eq("is_archived", true)
          .order("show_name", { ascending: true })
          .order("id", { ascending: true })
          .range(offset, offset + LIBRARY_PAGE_SIZE - 1);

        if (fetchError) throw fetchError;
        const page = (data as LibraryShow[]) || [];
        allLibrary.push(...page);
        if (page.length < LIBRARY_PAGE_SIZE) break;
        offset += LIBRARY_PAGE_SIZE;
      }

      let csvContent = "Show Name,Latest Episode,Total Episodes,Last Watched\n";
      allLibrary.forEach((show) => {
        const safeName = sanitizeCsvField(show.show_name);
        const latestEp = show.latest_episode || 0;
        const totalEp =
          show.total_episodes !== null && show.total_episodes !== undefined
            ? sanitizeCsvField(show.total_episodes)
            : '""';
        const safeDate = sanitizeCsvField(
          formatExportTimestamp(show.updated_at)
        );
        csvContent += `${safeName},${latestEp},${totalEp},${safeDate}\n`;
      });

      downloadCsvFile(
        csvContent,
        `raybrook_library_${new Date().toISOString().split("T")[0]}.csv`
      );
      setSuccess("Library exported as CSV successfully!");
    } catch (err: unknown) {
      console.error("Library export error:", err);
      setError("Failed to export library data.");
    } finally {
      setExportingType(null);
    }
  };

  const handleExportLogs = async () => {
    if (!currentUser || exportingType) return;
    setExportingType("logs");
    setError(null);
    setSuccess(null);

    try {
      const allLogs: WatchLog[] = [];
      let offset = 0;

      while (true) {
        const { data, error: fetchError } = await supabase
          .from("logs")
          .select("id, show_name, episode, created_at")
          .eq("user_id", currentUser.id)
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .range(offset, offset + LIBRARY_PAGE_SIZE - 1);

        if (fetchError) throw fetchError;
        const page = (data as WatchLog[]) || [];
        allLogs.push(...page);
        if (page.length < LIBRARY_PAGE_SIZE) break;
        offset += LIBRARY_PAGE_SIZE;
      }

      let csvContent = "Show Name,Episode,Timestamp\n";
      allLogs.forEach((entry) => {
        const safeName = sanitizeCsvField(entry.show_name);
        const ep = entry.episode || 0;
        const safeDate = sanitizeCsvField(
          formatExportTimestamp(entry.created_at)
        );
        csvContent += `${safeName},${ep},${safeDate}\n`;
      });

      downloadCsvFile(
        csvContent,
        `raybrook_logs_${new Date().toISOString().split("T")[0]}.csv`
      );
      setSuccess("Watch logs exported as CSV successfully!");
    } catch (err: unknown) {
      console.error("Logs export error:", err);
      setError("Failed to export watch logs.");
    } finally {
      setExportingType(null);
    }
  };

  const copyToClipboard = (text: string, type: "uid" | "api") => {
    navigator.clipboard.writeText(text);
    if (type === "uid") {
      setCopiedUid(true);
      setTimeout(() => setCopiedUid(false), 2000);
    } else {
      setCopiedApi(true);
      setTimeout(() => setCopiedApi(false), 2000);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#FAFAFA] font-sans flex flex-col animate-pulse">
        {/* Topbar Skeleton */}
        <header className="bg-white border-b border-slate-200 px-8 py-2 flex items-center justify-between sticky top-0 z-40">
          <div className="flex items-center gap-2.5">
            <div className="w-12 h-12 rounded-lg bg-slate-200" />
            <div className="h-6 w-28 rounded-md bg-slate-200" />
          </div>
          <div className="w-9 h-9 rounded-full bg-slate-200" />
        </header>

        {/* Main Layout Skeleton */}
        <main className="flex-1 flex justify-center py-10 px-8 w-full max-w-[1750px] mx-auto">
          <div className="w-full flex justify-center flex-col md:flex-row gap-5">
            {/* Sidebar Skeleton */}
            <aside className="w-full md:w-64 shrink-0 flex flex-col">
              <div className="h-5 w-36 rounded bg-slate-200 mb-8 mx-4" />
              <div className="space-y-2">
                {[0, 1, 2, 3].map((i) => (
                  <div
                    key={i}
                    className={`h-12 w-full rounded-xl ${
                      i === 0 ? "bg-slate-300" : "bg-slate-200/70"
                    }`}
                  />
                ))}
              </div>
            </aside>

            {/* Content Card Skeleton */}
            <div className="flex-1 max-w-5xl">
              <div className="bg-white rounded-3xl border border-slate-100 overflow-hidden shadow-[0_2px_10px_-3px_rgba(0,0,0,0.05)]">
                <div className="p-8 border-b border-slate-100 flex flex-col items-center bg-slate-50/50 gap-3">
                  <div className="w-20 h-20 rounded-full bg-slate-200" />
                  <div className="h-7 w-48 rounded-lg bg-slate-200" />
                  <div className="h-4 w-64 rounded bg-slate-200/70" />
                </div>
                <div className="px-10 py-6 space-y-4">
                  {[0, 1, 2, 3, 4].map((i) => (
                    <div
                      key={i}
                      className="h-16 w-full rounded-xl bg-slate-100 border border-slate-100"
                    />
                  ))}
                </div>
              </div>
            </div>
          </div>
        </main>
      </div>
    );
  }

  const renderHeader = () => {
    switch (activeTab) {
      case "settings":
        return {
          icon: <UserIcon className="w-10 h-10 text-slate-900" />,
          title: originalUsername || "Your Account",
          desc: "Manage your Ray Brook settings",
        };
      case "logs":
        return {
          icon: <FileText className="w-10 h-10 text-slate-900" />,
          title: "Activity Logs",
          desc: "View your history and sync events",
        };
      case "library":
        return {
          icon: <BookOpen className="w-10 h-10 text-slate-900" />,
          title: "Your Library",
          desc: "Manage your custom collections",
        };
      case "how-to-use":
        return {
          icon: <HelpCircle className="w-10 h-10 text-slate-900" />,
          title: "How to Use",
          desc: "Learn how to get the most out of Ray Brook",
        };
    }
  };

  const headerInfo = renderHeader();

  return (
    <div className="min-h-screen bg-[#FAFAFA] font-sans text-slate-800 flex flex-col">
      {/* Streamlined Topbar */}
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
          <div className="relative" ref={menuRef}>
            <button
              onClick={() => setMenuOpen(!menuOpen)}
              className="flex items-center gap-2 hover:bg-slate-50 p-2 rounded-full transition-colors border border-transparent hover:border-slate-200"
            >
              <div className="w-9 h-9 bg-slate-100 rounded-full flex items-center justify-center border border-slate-200">
                <UserIcon className="w-5 h-5 text-slate-600" />
              </div>
            </button>

            {menuOpen && (
              <div className="absolute right-0 mt-2 w-48 bg-white rounded-xl shadow-lg border border-slate-100 py-2 z-50 animate-in fade-in slide-in-from-top-2">
                <div className="px-4 py-2 border-b border-slate-50 mb-1">
                  <p className="text-sm font-bold text-slate-900 truncate">
                    {originalUsername || email}
                  </p>
                </div>
                <button
                  onClick={handleLogout}
                  className="w-full text-left px-4 py-2 text-sm text-red-600 hover:bg-red-50 flex items-center gap-2 transition-colors"
                >
                  <LogOut className="w-4 h-4" /> Sign out
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Main Settings Layout */}
      <main className="flex-1 flex justify-center py-10 px-8 w-full max-w-[1750px] mx-auto">
        <div className="w-full flex justify-center flex-col md:flex-row gap-5">
          {/* LEFT SIDEBAR */}
          <aside className="w-full md:w-64 shrink-0 flex flex-col">
            <button
              onClick={() => router.push(publicUid ? `/u/${publicUid}` : "/")}
              className="flex items-center gap-2 text-sm font-bold text-slate-500 hover:text-slate-900 transition-colors mb-8 px-4 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" /> Back to Dashboard
            </button>

            <nav className="space-y-2">
              <button
                onClick={() => setActiveTab("settings")}
                className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl font-bold transition-colors ${
                  activeTab === "settings"
                    ? "bg-slate-900 text-white shadow-md"
                    : "text-slate-600 hover:bg-slate-200/50 hover:text-slate-900"
                }`}
              >
                <Settings className="w-5 h-5" /> User Settings
              </button>

              <button
                onClick={() => setActiveTab("library")}
                className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl font-bold transition-colors ${
                  activeTab === "library"
                    ? "bg-slate-900 text-white shadow-md"
                    : "text-slate-600 hover:bg-slate-200/50 hover:text-slate-900"
                }`}
              >
                <BookOpen className="w-5 h-5" /> Library
              </button>

              <button
                onClick={() => setActiveTab("logs")}
                className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl font-bold transition-colors ${
                  activeTab === "logs"
                    ? "bg-slate-900 text-white shadow-md"
                    : "text-slate-600 hover:bg-slate-200/50 hover:text-slate-900"
                }`}
              >
                <FileText className="w-5 h-5" /> Logs
              </button>

              <button
                onClick={() => setActiveTab("how-to-use")}
                className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl font-bold transition-colors ${
                  activeTab === "how-to-use"
                    ? "bg-slate-900 text-white shadow-md"
                    : "text-slate-600 hover:bg-slate-200/50 hover:text-slate-900"
                }`}
              >
                <HelpCircle className="w-5 h-5" /> How to use
              </button>
            </nav>
          </aside>

          {/* RIGHT CONTENT AREA */}
          <div className="flex-1 max-w-5xl">
            <div className="bg-white rounded-3xl shadow-[0_2px_10px_-3px_rgba(0,0,0,0.05)] border border-slate-100 overflow-hidden">
              <div className="p-8 border-b border-slate-100 flex flex-col items-center text-center bg-slate-50/50">
                <div className="w-20 h-20 bg-slate-200/50 rounded-full flex items-center justify-center mb-2 shadow-inner">
                  {headerInfo.icon}
                </div>
                <h1 className="text-3xl font-bold text-slate-900">
                  {headerInfo.title}
                </h1>
                <p className="text-slate-500 text-sm mt-1">{headerInfo.desc}</p>
              </div>
              <div className="px-10 py-6 space-y-6">
                {/* SETTINGS TAB */}
                {activeTab === "settings" && (
                  <>
                    {error && (
                      <div className="bg-red-50 border border-red-200 text-red-600 text-sm p-4 rounded-xl text-center font-medium">
                        {error}
                      </div>
                    )}
                    {success && (
                      <div className="bg-emerald-50 border border-emerald-200 text-emerald-600 text-sm p-4 rounded-xl text-center font-medium">
                        {success}
                      </div>
                    )}

                    {/* 1. Profile Section */}
                    <section>
                      <h2 className="text-sm font-bold text-slate-900 uppercase tracking-wider mb-4 flex items-center gap-2">
                        <UserIcon className="w-4 h-4 text-slate-400" /> Profile
                        Details
                      </h2>

                      <div className="space-y-2">
                        <div className="bg-slate-50 px-4 py-2 rounded-xl border border-slate-100">
                          {!isEditing ? (
                            <div className="flex items-center justify-between">
                              <div>
                                <p className="font-bold text-slate-900">
                                  Username
                                </p>
                                <p className="text-sm text-slate-500">
                                  {originalUsername}
                                </p>
                              </div>
                              <button
                                onClick={() => {
                                  setSuccess(null);
                                  setIsEditing(true);
                                }}
                                className="px-4 py-2 bg-white border border-slate-200 font-bold text-sm text-slate-700 rounded-lg hover:bg-slate-50 transition-colors"
                              >
                                Edit
                              </button>
                            </div>
                          ) : (
                            <form
                              onSubmit={handleUpdate}
                              className="flex flex-col sm:flex-row sm:items-end gap-3"
                            >
                              <div className="flex-1">
                                <label className="block text-sm font-bold text-slate-700 mb-1">
                                  Username
                                </label>
                                <input
                                  type="text"
                                  value={username}
                                  onChange={(e) => setUsername(e.target.value)}
                                  required
                                  autoFocus
                                  className="w-full px-3.5 py-2 rounded-lg bg-white border border-slate-200 text-slate-900 font-medium focus:outline-none focus:border-slate-900 focus:ring-1 focus:ring-slate-900 transition-all"
                                />
                              </div>
                              <div className="flex gap-1 mt-1 sm:mt-0">
                                <button
                                  type="button"
                                  onClick={handleCancelEdit}
                                  className="px-4 py-2.5 bg-white border border-slate-200 font-bold text-sm text-slate-600 rounded-lg hover:bg-slate-50 transition-colors"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="submit"
                                  disabled={saving}
                                  className="px-6 py-2.5 bg-slate-900 text-white font-bold text-sm rounded-lg hover:bg-slate-800 transition-colors flex items-center justify-center min-w-[80px]"
                                >
                                  {saving ? (
                                    <Loader2 className="w-4 h-4 animate-spin" />
                                  ) : (
                                    "Save"
                                  )}
                                </button>
                              </div>
                            </form>
                          )}
                        </div>

                        {/* Read-Only Information */}
                        <div className="bg-slate-50 px-4 py-2 rounded-xl border border-slate-100 flex flex-col gap-1">
                          <p className="font-bold text-slate-900">
                            Email Address
                          </p>
                          <p className="text-sm text-slate-500 truncate">
                            {email}
                          </p>
                        </div>
                        <div className="bg-slate-50 px-4 py-2 rounded-xl border border-slate-100 flex items-center justify-between gap-2">
                          <div className="overflow-hidden mr-2">
                            <p className="font-bold text-slate-900">UID</p>
                            <p className="text-sm text-slate-500 truncate font-mono">
                              {publicUid}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {publicUid && (
                              <Link
                                href={`/u/${publicUid}`}
                                className="inline-flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 text-slate-700 font-bold text-xs rounded-lg hover:bg-slate-50 transition-colors"
                                title="View Public Watchlist"
                              >
                                <span className="hidden sm:inline">
                                  View Public Watchlist
                                </span>
                                <ExternalLink className="w-3.5 h-3.5" />
                              </Link>
                            )}
                            <button
                              type="button"
                              onClick={() => copyToClipboard(publicUid, "uid")}
                              className="p-2 bg-white border border-slate-200 text-slate-600 rounded-lg hover:bg-slate-50 transition-colors shrink-0"
                              title="Copy UID"
                            >
                              {copiedUid ? (
                                <Check className="w-4 h-4 text-emerald-500" />
                              ) : (
                                <Copy className="w-4 h-4" />
                              )}
                            </button>
                          </div>
                        </div>
                      </div>
                    </section>

                    <hr className="border-slate-100" />

                    {/* 2. Security Section */}
                    <section>
                      <h2 className="text-sm font-bold text-slate-900 uppercase tracking-wider mb-4 flex items-center gap-2">
                        <KeyRound className="w-4 h-4 text-slate-400" /> Security
                      </h2>
                      <div className="flex items-center justify-between bg-slate-50 px-4 py-2 rounded-xl border border-slate-100">
                        <div>
                          <p className="font-bold text-slate-900">Password</p>
                          <p className="text-sm text-slate-500">
                            Update your account password
                          </p>
                        </div>
                        <button
                          onClick={() => router.push("/update-password")}
                          className="px-4 py-2 bg-white border border-slate-200 text-slate-700 font-bold text-sm rounded-lg hover:bg-slate-50 transition-colors"
                        >
                          Change Password
                        </button>
                      </div>
                    </section>

                    <hr className="border-slate-100" />

                    {/* 3. Developer & Data Section */}
                    <section>
                      <h2 className="text-sm font-bold text-slate-900 uppercase tracking-wider mb-4 flex items-center gap-2">
                        <Code className="w-4 h-4 text-slate-400" /> Developer &
                        Data
                      </h2>

                      <div className="space-y-2">
                        <div className="bg-slate-50 px-4 py-3 rounded-xl border border-slate-100 flex items-center justify-between">
                          <div className="overflow-hidden mr-4 flex-1">
                            <p className="font-bold text-slate-900">
                              Extension API Key
                            </p>
                            <p className="text-sm text-slate-500 truncate font-mono">
                              {apiKey
                                ? showApiKey
                                  ? apiKey
                                  : "••••••••••••••••••••"
                                : "No key generated"}
                            </p>
                          </div>
                          {apiKey ? (
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => setShowApiKey(!showApiKey)}
                                className="p-2 bg-white border border-slate-200 text-slate-600 rounded-lg hover:bg-slate-50 transition-colors"
                                title={
                                  showApiKey
                                    ? "Hide API Key"
                                    : "Reveal API Key"
                                }
                              >
                                {showApiKey ? (
                                  <EyeOff className="w-4 h-4" />
                                ) : (
                                  <Eye className="w-4 h-4" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => copyToClipboard(apiKey, "api")}
                                className="p-2 bg-white border border-slate-200 text-slate-600 rounded-lg hover:bg-slate-50 transition-colors"
                                title="Copy API Key"
                              >
                                {copiedApi ? (
                                  <Check className="w-4 h-4 text-emerald-500" />
                                ) : (
                                  <Copy className="w-4 h-4" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={handleRegenerateApiKey}
                                disabled={generatingKey}
                                className="p-2 bg-white border border-slate-200 text-slate-600 rounded-lg hover:bg-slate-50 transition-colors disabled:opacity-50"
                                title="Regenerate API Key"
                              >
                                {generatingKey ? (
                                  <Loader2 className="w-4 h-4 animate-spin" />
                                ) : (
                                  <RotateCw className="w-4 h-4" />
                                )}
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={handleGenerateApiKey}
                              disabled={generatingKey}
                              className="px-4 py-2 bg-white border border-slate-200 font-bold text-sm text-slate-700 rounded-lg hover:bg-slate-50 transition-colors shrink-0 flex items-center gap-2"
                            >
                              {generatingKey ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                              ) : null}
                              {generatingKey ? "Generating" : "Generate"}
                            </button>
                          )}
                        </div>

                        <div className="flex items-center justify-between bg-slate-50 px-4 py-2 rounded-xl border border-slate-100">
                          <div>
                            <p className="font-bold text-slate-900">
                              Export Library
                            </p>
                            <p className="text-sm text-slate-500">
                              Download your completed Library as a CSV file
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={handleExportLibrary}
                            disabled={exportingType !== null}
                            className="px-4 py-2 bg-white border border-slate-200 text-slate-700 font-bold text-sm rounded-lg hover:bg-slate-50 transition-colors flex items-center gap-2 shrink-0 disabled:opacity-50 cursor-pointer"
                          >
                            {exportingType === "library" ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <Download className="w-4 h-4" />
                            )}
                            {exportingType === "library"
                              ? "Exporting"
                              : "Export"}
                          </button>
                        </div>

                        <div className="flex items-center justify-between bg-slate-50 px-4 py-2 rounded-xl border border-slate-100">
                          <div>
                            <p className="font-bold text-slate-900">
                              Export Logs
                            </p>
                            <p className="text-sm text-slate-500">
                              Download your watch logs history as a CSV file
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={handleExportLogs}
                            disabled={exportingType !== null}
                            className="px-4 py-2 bg-white border border-slate-200 text-slate-700 font-bold text-sm rounded-lg hover:bg-slate-50 transition-colors flex items-center gap-2 shrink-0 disabled:opacity-50 cursor-pointer"
                          >
                            {exportingType === "logs" ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <Download className="w-4 h-4" />
                            )}
                            {exportingType === "logs" ? "Exporting" : "Export"}
                          </button>
                        </div>

                        <div className="flex items-center justify-between bg-slate-50 px-4 py-2 rounded-xl border border-slate-100">
                          <div>
                            <p className="font-bold text-slate-900">
                              Import Data
                            </p>
                            <p className="text-sm text-slate-500">
                              Bulk import completed titles into your Library via
                              CSV or paste
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setIsImportModalOpen(true)}
                            className="px-4 py-2 bg-white border border-slate-200 text-slate-700 font-bold text-sm rounded-lg hover:bg-slate-50 transition-colors flex items-center gap-2 shrink-0 cursor-pointer"
                          >
                            <Upload className="w-4 h-4" />
                            Import
                          </button>
                        </div>
                      </div>
                    </section>
                  </>
                )}

                {/* LOGS TAB */}
                {activeTab === "logs" && (
                  <div className="space-y-4">
                    {/* Reassurance Strip */}
                    <div className="bg-blue-50/80 border border-blue-100 rounded-xl px-4 py-3 flex items-start gap-2.5">
                      <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                      <p className="text-xs font-medium text-blue-900">
                        Showing your 100 most recent logs. Older watch history
                        is still safely saved.
                      </p>
                    </div>

                    {/* Controls Bar */}
                    <div className="flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center">
                      <div className="relative flex-1">
                        <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={logsSearch}
                          onChange={(e) => {
                            setLogsSearch(e.target.value);
                            setLogsVisibleCount(LOGS_PAGE_SIZE);
                          }}
                          placeholder="Search logs..."
                          className="w-full pl-10 pr-9 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-900 font-medium focus:outline-none focus:border-slate-900 focus:ring-1 focus:ring-slate-900 transition-all"
                        />
                        {logsSearch && (
                          <button
                            type="button"
                            onClick={() => {
                              setLogsSearch("");
                              setLogsVisibleCount(LOGS_PAGE_SIZE);
                            }}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                            aria-label="Clear log search"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            setLogsSort((prev) =>
                              prev === "newest" ? "oldest" : "newest"
                            )
                          }
                          className="px-3.5 py-2.5 bg-white border border-slate-200 text-slate-700 font-bold text-xs rounded-xl hover:bg-slate-50 transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <ArrowUpDown className="w-3.5 h-3.5" />
                          <span>
                            {logsSort === "newest"
                              ? "Newest First"
                              : "Oldest First"}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            currentUser && fetchLogs(currentUser.id)
                          }
                          disabled={logsLoading}
                          className="p-2.5 bg-white border border-slate-200 text-slate-700 rounded-xl hover:bg-slate-50 transition-colors disabled:opacity-50 cursor-pointer"
                          title="Refresh logs"
                          aria-label="Refresh logs"
                        >
                          <RotateCw
                            className={`w-4 h-4 ${
                              logsLoading ? "animate-spin" : ""
                            }`}
                          />
                        </button>
                      </div>
                    </div>

                    {logsError && (
                      <div className="bg-red-50 border border-red-200 text-red-600 text-sm p-4 rounded-xl text-center font-medium">
                        {logsError}
                      </div>
                    )}

                    {/* Loading Skeletons */}
                    {logsLoading && (
                      <div className="space-y-2.5 animate-pulse">
                        {[0, 1, 2, 3, 4, 5].map((i) => (
                          <div
                            key={i}
                            className="h-16 w-full rounded-xl bg-slate-100 border border-slate-100"
                          />
                        ))}
                      </div>
                    )}

                    {/* Empty State */}
                    {!logsLoading && filteredAndSortedLogs.length === 0 && (
                      <div className="flex flex-col items-center justify-center py-14 text-center">
                        <div className="w-14 h-14 bg-slate-100 rounded-full flex items-center justify-center mb-3">
                          <FileText className="w-7 h-7 text-slate-400" />
                        </div>
                        <h3 className="text-lg font-bold text-slate-900 mb-1">
                          {logs.length === 0
                            ? "No Watch Logs"
                            : "No results found"}
                        </h3>
                        <p className="text-sm text-slate-500 max-w-sm">
                          {logs.length === 0
                            ? "Start logging episodes with the browser extension or bookmarklet to see your history here."
                            : `No log entries match "${logsSearch}".`}
                        </p>
                      </div>
                    )}

                    {/* Log Rows */}
                    {!logsLoading && filteredAndSortedLogs.length > 0 && (
                      <>
                        <div className="divide-y divide-slate-100 border border-slate-100 rounded-2xl overflow-hidden bg-white">
                          {visibleLogs.map((entry) => (
                            <div
                              key={entry.id}
                              className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 hover:bg-slate-50/70 transition-colors"
                            >
                              <div className="min-w-0 flex-1">
                                <p className="text-sm font-bold text-slate-900 truncate">
                                  {entry.show_name}
                                </p>
                                <p
                                  className="text-xs text-slate-500 mt-0.5"
                                  suppressHydrationWarning
                                >
                                  {new Date(entry.created_at).toLocaleString(
                                    "en-US",
                                    {
                                      month: "short",
                                      day: "numeric",
                                      year: "numeric",
                                      hour: "numeric",
                                      minute: "2-digit",
                                      hour12: true,
                                    }
                                  )}
                                </p>
                              </div>
                              <span className="self-start sm:self-center shrink-0 px-2.5 py-1 rounded-full bg-slate-100 border border-slate-200 text-xs font-bold text-slate-700">
                                Episode {entry.episode}
                              </span>
                            </div>
                          ))}
                        </div>

                        {/* Pagination Footer */}
                        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-1">
                          <p className="text-xs font-medium text-slate-500">
                            Showing {visibleLogs.length} of{" "}
                            {filteredAndSortedLogs.length} logs
                          </p>
                          {visibleLogs.length < filteredAndSortedLogs.length && (
                            <button
                              type="button"
                              onClick={() =>
                                setLogsVisibleCount(
                                  (prev) => prev + LOGS_PAGE_SIZE
                                )
                              }
                              className="px-4 py-2 bg-white border border-slate-200 text-slate-700 font-bold text-xs rounded-xl hover:bg-slate-50 transition-colors cursor-pointer"
                            >
                              Load More
                            </button>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                )}

                {/* LIBRARY TAB */}
                {activeTab === "library" && (
                  <div className="space-y-4">
                    {!libraryLoading && attentionCount > 0 && (
                      <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                          <p className="text-xs font-medium text-amber-900">
                            {unmatchedCount > 0 && needsReviewCount > 0
                              ? `${unmatchedCount} unmatched · ${needsReviewCount} to confirm`
                              : needsReviewCount > 0
                                ? `${needsReviewCount} ${
                                    needsReviewCount === 1
                                      ? "title needs"
                                      : "titles need"
                                  } match confirmation`
                                : `${unmatchedCount} ${
                                    unmatchedCount === 1 ? "title" : "titles"
                                  } couldn't auto-match episode counts`}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setShowUnmatchedOnly((prev) => !prev)
                          }
                          className="self-start sm:self-center shrink-0 px-3 py-1.5 bg-white border border-amber-300 text-amber-800 font-bold text-xs rounded-lg hover:bg-amber-100/60 transition-colors cursor-pointer"
                        >
                          {effectiveAttentionOnly
                            ? "Show all"
                            : unmatchedCount > 0 && needsReviewCount > 0
                              ? "Show all needing attention"
                              : needsReviewCount > 0
                                ? "Show needs review"
                                : "Show unmatched only"}
                        </button>
                      </div>
                    )}

                    {/* Controls Bar */}
                    <div className="flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center">
                      <div className="relative flex-1">
                        <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={librarySearch}
                          onChange={(e) => setLibrarySearch(e.target.value)}
                          placeholder="Search library..."
                          className="w-full pl-10 pr-9 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-900 font-medium focus:outline-none focus:border-slate-900 focus:ring-1 focus:ring-slate-900 transition-all"
                        />
                        {librarySearch && (
                          <button
                            type="button"
                            onClick={() => setLibrarySearch("")}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                            aria-label="Clear library search"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        )}
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0">
                        {libraryLoaded && !libraryLoading && (
                          <span className="text-xs font-bold text-slate-500 px-2">
                            {libraryItems.length} completed series
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            currentUser && fetchLibrary(currentUser.id)
                          }
                          disabled={libraryLoading}
                          className="p-2.5 bg-white border border-slate-200 text-slate-700 rounded-xl hover:bg-slate-50 transition-colors disabled:opacity-50 cursor-pointer"
                          title="Refresh library"
                          aria-label="Refresh library"
                        >
                          <RotateCw
                            className={`w-4 h-4 ${
                              libraryLoading ? "animate-spin" : ""
                            }`}
                          />
                        </button>
                      </div>
                    </div>

                    {libraryError && (
                      <div className="bg-red-50 border border-red-200 text-red-600 text-sm p-4 rounded-xl text-center font-medium">
                        {libraryError}
                      </div>
                    )}

                    {/* Loading Skeletons */}
                    {libraryLoading && (
                      <div className="space-y-2.5 animate-pulse">
                        {[0, 1, 2, 3, 4, 5].map((i) => (
                          <div
                            key={i}
                            className="h-14 w-full rounded-xl bg-slate-100 border border-slate-100"
                          />
                        ))}
                      </div>
                    )}

                    {/* Empty State */}
                    {!libraryLoading && groupedLibrary.length === 0 && (
                      <div className="flex flex-col items-center justify-center py-14 text-center">
                        <div className="w-14 h-14 bg-slate-100 rounded-full flex items-center justify-center mb-3">
                          <BookOpen className="w-7 h-7 text-slate-400" />
                        </div>
                        <h3 className="text-lg font-bold text-slate-900 mb-1">
                          {libraryItems.length === 0
                            ? "Your Library is Empty"
                            : "No matching titles"}
                        </h3>
                        <p className="text-sm text-slate-500 max-w-sm">
                          {libraryItems.length === 0
                            ? "Completed and archived series will appear here in alphabetical order."
                            : effectiveAttentionOnly
                              ? librarySearch
                                ? `No titles needing attention match "${librarySearch}".`
                                : "All titles are matched and confirmed."
                              : `No library titles match "${librarySearch}".`}
                        </p>
                      </div>
                    )}

                    {/* Alphabetical Groups */}
                    {!libraryLoading && groupedLibrary.length > 0 && (
                      <div className="space-y-5">
                        {groupedLibrary.map(([letter, items]) => (
                          <div key={letter} className="space-y-2">
                            <div className="flex items-center gap-2 px-1">
                              <span className="w-7 h-7 rounded-lg bg-slate-900 text-white text-xs font-bold flex items-center justify-center">
                                {letter}
                              </span>
                              <span className="text-xs font-bold text-slate-400">
                                {items.length}
                              </span>
                            </div>
                            <div className="divide-y divide-slate-100 border border-slate-100 rounded-2xl overflow-hidden bg-white">
                              {items.map((item) => {
                                const isPending =
                                  hasMetadataColumn &&
                                  item.total_episodes === null &&
                                  !item.metadata_checked_at;
                                const isUnmatched = isRowUnmatched(item);
                                const isNeedsReview = isRowNeedsReview(item);
                                const isMatched =
                                  item.total_episodes !== null &&
                                  item.total_episodes > 0;
                                const isRenaming =
                                  isUnmatched && renamingId === item.id;

                                if (isRenaming) {
                                  return (
                                    <div
                                      key={item.id}
                                      className="px-4 py-3 space-y-2 bg-amber-50/40"
                                    >
                                      <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                                        <input
                                          type="text"
                                          value={renameValue}
                                          onChange={(e) =>
                                            setRenameValue(e.target.value)
                                          }
                                          onKeyDown={(e) => {
                                            if (e.key === "Enter") {
                                              e.preventDefault();
                                              handleSaveRename(item);
                                            } else if (e.key === "Escape") {
                                              e.preventDefault();
                                              cancelRenaming();
                                            }
                                          }}
                                          disabled={renameSaving}
                                          autoFocus
                                          aria-label="New title"
                                          className="flex-1 min-w-0 px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-sm font-bold text-slate-900 focus:outline-none focus:border-slate-900 focus:ring-1 focus:ring-slate-900 disabled:opacity-60"
                                        />
                                        <div className="flex items-center gap-1.5 shrink-0">
                                          <button
                                            type="button"
                                            onClick={() =>
                                              handleSaveRename(item)
                                            }
                                            disabled={renameSaving}
                                            className="px-3 py-1.5 bg-slate-900 text-white font-bold text-xs rounded-lg hover:bg-slate-800 transition-colors disabled:opacity-50 cursor-pointer flex items-center gap-1.5"
                                          >
                                            {renameSaving && (
                                              <Loader2 className="w-3 h-3 animate-spin" />
                                            )}
                                            Save
                                          </button>
                                          <button
                                            type="button"
                                            onClick={cancelRenaming}
                                            disabled={renameSaving}
                                            className="px-3 py-1.5 bg-white border border-slate-200 text-slate-700 font-bold text-xs rounded-lg hover:bg-slate-100 transition-colors disabled:opacity-50 cursor-pointer"
                                          >
                                            Cancel
                                          </button>
                                        </div>
                                      </div>
                                      {renameError && (
                                        <p className="text-xs font-medium text-red-600">
                                          {renameError}
                                        </p>
                                      )}
                                    </div>
                                  );
                                }

                                return (
                                  <div
                                    key={item.id}
                                    className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                                  >
                                    <p className="text-sm font-bold text-slate-900 truncate min-w-0 flex-1">
                                      {item.show_name}
                                    </p>
                                    <div className="shrink-0 flex items-center gap-2">
                                      {item.media_format &&
                                        item.media_format.trim().length > 0 && (
                                          <span className="px-2 py-0.5 rounded-md bg-slate-50 border border-slate-200/80 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                                            {item.media_format}
                                          </span>
                                        )}
                                      {isMatched && (
                                        <span className="px-2.5 py-1 rounded-full bg-slate-100 border border-slate-200 text-xs font-bold text-slate-700">
                                          {item.total_episodes}{" "}
                                          {item.total_episodes === 1
                                            ? "ep"
                                            : "eps"}
                                        </span>
                                      )}
                                      {isNeedsReview && (
                                        <>
                                          <button
                                            type="button"
                                            onClick={() =>
                                              handleConfirmMatch(item)
                                            }
                                            disabled={confirmingId === item.id}
                                            className="px-3 py-1 bg-emerald-600 text-white font-bold text-xs rounded-lg hover:bg-emerald-700 transition-colors disabled:opacity-50 cursor-pointer flex items-center gap-1"
                                          >
                                            {confirmingId === item.id ? (
                                              <Loader2 className="w-3 h-3 animate-spin" />
                                            ) : (
                                              <Check className="w-3 h-3" />
                                            )}
                                            Confirm
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() =>
                                              setMatchingShow(item)
                                            }
                                            disabled={confirmingId === item.id}
                                            className="px-3 py-1 bg-white border border-slate-200 text-slate-700 font-bold text-xs rounded-lg hover:bg-slate-100 hover:border-slate-300 transition-colors disabled:opacity-50 cursor-pointer"
                                          >
                                            Change
                                          </button>
                                        </>
                                      )}
                                      {isMatched && !isNeedsReview && (
                                        <button
                                          type="button"
                                          onClick={() => setMatchingShow(item)}
                                          className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                                          title="Change AniList match"
                                          aria-label="Change AniList match"
                                        >
                                          <Pencil className="w-3.5 h-3.5" />
                                        </button>
                                      )}
                                      {isPending && (
                                        <>
                                          <span className="px-2.5 py-1 rounded-full bg-slate-100 border border-slate-200 text-xs font-bold text-slate-500">
                                            Pending
                                          </span>
                                          <button
                                            type="button"
                                            onClick={() =>
                                              setMatchingShow(item)
                                            }
                                            className="px-3 py-1 bg-white border border-slate-200 text-slate-700 font-bold text-xs rounded-lg hover:bg-slate-100 hover:border-slate-300 transition-colors cursor-pointer"
                                          >
                                            Match
                                          </button>
                                        </>
                                      )}
                                      {isUnmatched && (
                                        <>
                                          <span className="px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-xs font-bold text-amber-700">
                                            Unmatched
                                          </span>
                                          <button
                                            type="button"
                                            onClick={() => startRenaming(item)}
                                            className="px-3 py-1 bg-white border border-slate-200 text-slate-700 font-bold text-xs rounded-lg hover:bg-slate-100 hover:border-slate-300 transition-colors cursor-pointer"
                                          >
                                            Rename
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() =>
                                              setMatchingShow(item)
                                            }
                                            className="px-3 py-1 bg-white border border-slate-200 text-slate-700 font-bold text-xs rounded-lg hover:bg-slate-100 hover:border-slate-300 transition-colors cursor-pointer"
                                          >
                                            Match
                                          </button>
                                        </>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* HOW TO USE TAB */}
                {activeTab === "how-to-use" && (
                  <HowToUseGuide
                    variant="full"
                    onGoToSettings={() => setActiveTab("settings")}
                  />
                )}
              </div>
            </div>
          </div>
        </div>
      </main>

      {currentUser && (
        <>
          <LibraryImportModal
            isOpen={isImportModalOpen}
            userId={currentUser.id}
            onClose={() => setIsImportModalOpen(false)}
            onImportComplete={handleImportComplete}
          />
          <LibraryMatchModal
            item={matchingShow}
            userId={currentUser.id}
            onClose={() => setMatchingShow(null)}
            onMatched={handleMatchedShow}
          />
        </>
      )}
    </div>
  );
}
