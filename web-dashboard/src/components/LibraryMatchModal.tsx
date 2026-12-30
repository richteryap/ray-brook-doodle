"use client";

import { useState, useEffect } from "react";
import {
  X,
  Search,
  Loader2,
  AlertTriangle,
  Trash2,
  ArrowLeft,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import {
  searchAnimeTitlesWithStatus,
  type AniListSearchMatch,
} from "@/lib/anilist";
import { normalizeTitle } from "@/utils/mediaParser";

export interface LibraryMatchModalProps {
  item: { id: string; show_name: string } | null;
  userId: string;
  onClose: () => void;
  onMatched: (
    id: string,
    showName: string,
    totalEpisodes: number,
    checkedAt: string,
    mediaFormat: string | null,
  ) => void;
  onRemoved: (id: string) => void;
}

const DEBOUNCE_MS = 350;
const PAGE_SIZE = 1000;

function isMissingOptionalColumnError(
  err: { code?: string | null; message?: string | null } | null | undefined,
): boolean {
  if (!err) return false;
  return (
    err.code === "42703" ||
    /metadata_checked_at|media_format|metadata_needs_review|duplicate_of/i.test(
      err.message || "",
    )
  );
}

export default function LibraryMatchModal({
  item,
  userId,
  onClose,
  onMatched,
  onRemoved,
}: LibraryMatchModalProps) {
  const itemId = item?.id ?? null;
  const itemShowName = item?.show_name ?? "";

  const [query, setQuery] = useState("");
  const [results, setResults] = useState<AniListSearchMatch[]>([]);
  const [searching, setSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<number | null>(null);
  const [pendingMatch, setPendingMatch] = useState<AniListSearchMatch | null>(
    null,
  );
  const [removing, setRemoving] = useState(false);
  const [duplicateConflict, setDuplicateConflict] = useState<{
    existingTitle: string;
    isArchived: boolean;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (itemId) {
      setQuery(itemShowName);
      setResults([]);
      setSearching(false);
      setHasSearched(false);
      setSearchError(null);
      setSavingId(null);
      setPendingMatch(null);
      setRemoving(false);
      setDuplicateConflict(null);
      setError(null);
    }
  }, [itemId, itemShowName]);

  useEffect(() => {
    if (!itemId) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && savingId === null && !removing) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [itemId, savingId, removing, onClose]);

  useEffect(() => {
    if (!itemId) return;
    const trimmed = query.trim();
    if (!trimmed) {
      setResults([]);
      setSearching(false);
      setHasSearched(false);
      setSearchError(null);
      return;
    }

    const controller = new AbortController();
    setSearching(true);
    setSearchError(null);

    const timer = window.setTimeout(async () => {
      const response = await searchAnimeTitlesWithStatus(
        trimmed,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setResults(response.results);
      setSearchError(response.error);
      setHasSearched(true);
      setSearching(false);
    }, DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [itemId, query]);

  if (!item) return null;

  const handleSelectMatch = async (match: AniListSearchMatch) => {
    if (match.episodes === null || match.episodes <= 0 || removing) return;

    const canonicalTitle = match.title.trim() || item.show_name;
    setSavingId(match.id);
    setError(null);
    setDuplicateConflict(null);
    const nowIso = new Date().toISOString();

    try {
      const targetNorm = normalizeTitle(canonicalTitle);
      let offset = 0;

      while (true) {
        const { data: existingRows, error: checkError } = await supabase
          .from("active_shows")
          .select("id, show_name, is_archived")
          .eq("user_id", userId)
          .order("id", { ascending: true })
          .range(offset, offset + PAGE_SIZE - 1);

        if (checkError) {
          throw new Error(
            checkError.message || "Failed to check for duplicate titles.",
          );
        }

        const rows = existingRows || [];
        const duplicate = rows.find(
          (row) =>
            row.id !== item.id &&
            normalizeTitle(row.show_name) === targetNorm,
        );
        if (duplicate) {
          setDuplicateConflict({
            existingTitle: duplicate.show_name,
            isArchived: Boolean(duplicate.is_archived),
          });
          setSavingId(null);
          return;
        }

        if (rows.length < PAGE_SIZE) break;
        offset += PAGE_SIZE;
      }

      const fallbackPayloads = [
        {
          show_name: canonicalTitle,
          total_episodes: match.episodes,
          latest_episode: match.episodes,
          metadata_checked_at: nowIso,
          media_format: match.format ?? "",
          metadata_needs_review: false,
          duplicate_of: null,
        },
        {
          show_name: canonicalTitle,
          total_episodes: match.episodes,
          latest_episode: match.episodes,
          metadata_checked_at: nowIso,
          media_format: match.format ?? "",
          metadata_needs_review: false,
        },
        {
          show_name: canonicalTitle,
          total_episodes: match.episodes,
          latest_episode: match.episodes,
          metadata_checked_at: nowIso,
          media_format: match.format ?? "",
        },
        {
          show_name: canonicalTitle,
          total_episodes: match.episodes,
          latest_episode: match.episodes,
          metadata_checked_at: nowIso,
        },
        {
          show_name: canonicalTitle,
          total_episodes: match.episodes,
          latest_episode: match.episodes,
        },
      ];

      let result = await supabase
        .from("active_shows")
        .update(fallbackPayloads[0])
        .eq("user_id", userId)
        .eq("id", item.id)
        .eq("is_archived", true);

      for (let i = 1; i < fallbackPayloads.length; i++) {
        if (!result.error || !isMissingOptionalColumnError(result.error)) break;
        result = await supabase
          .from("active_shows")
          .update(fallbackPayloads[i])
          .eq("user_id", userId)
          .eq("id", item.id)
          .eq("is_archived", true);
      }

      if (result.error) {
        if (result.error.code === "23505") {
          setDuplicateConflict({
            existingTitle: canonicalTitle,
            isArchived: true,
          });
          return;
        }
        throw new Error(
          result.error.message || "Failed to update matched entry.",
        );
      }

      onMatched(
        item.id,
        canonicalTitle,
        match.episodes,
        nowIso,
        match.format ?? null,
      );
      onClose();
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : "Failed to save match. Please try again.";
      setError(message);
    } finally {
      setSavingId(null);
    }
  };

  const handleRemoveDuplicate = async () => {
    if (removing || savingId !== null) return;
    setRemoving(true);
    setError(null);

    try {
      const { error: deleteError } = await supabase
        .from("active_shows")
        .delete()
        .eq("user_id", userId)
        .eq("id", item.id)
        .eq("is_archived", true);

      if (deleteError) {
        throw new Error(deleteError.message || "Failed to remove duplicate.");
      }

      onRemoved(item.id);
      onClose();
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Failed to remove duplicate.",
      );
    } finally {
      setRemoving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && savingId === null && !removing) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="library-match-modal-title"
        className="w-full max-w-xl max-h-[85vh] bg-white rounded-3xl border border-slate-100 shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-6 py-5 border-b border-slate-100 bg-slate-50/50 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2
              id="library-match-modal-title"
              className="text-lg font-bold text-slate-900"
            >
              Match AniList Entry
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 truncate">
              Selecting a match will update{" "}
              <span className="font-bold text-slate-700">{item.show_name}</span>{" "}
              to the AniList title
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={savingId !== null || removing}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition-colors disabled:opacity-40 cursor-pointer shrink-0"
            aria-label="Close match modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Search Input */}
        {!pendingMatch && (
          <div className="px-6 pt-4 pb-3 border-b border-slate-100">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPendingMatch(null);
                  setDuplicateConflict(null);
                }}
                placeholder="Search AniList title..."
                autoFocus
                className="w-full pl-10 pr-9 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-900 font-medium focus:outline-none focus:border-slate-900 focus:ring-1 focus:ring-slate-900 transition-all"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    setPendingMatch(null);
                    setDuplicateConflict(null);
                  }}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                  aria-label="Clear search"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Results / Confirm Body */}
        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-2.5">
          {duplicateConflict && (
            <div className="bg-red-50 border border-red-200 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
              <div className="flex items-start gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <p className="text-xs font-medium text-red-800">
                  Already in your{" "}
                  <span className="font-bold">
                    {duplicateConflict.isArchived
                      ? "Library"
                      : "Currently Watching"}
                  </span>{" "}
                  as &quot;{duplicateConflict.existingTitle}&quot;.
                </p>
              </div>
              <button
                type="button"
                onClick={handleRemoveDuplicate}
                disabled={removing || savingId !== null}
                className="self-start sm:self-center shrink-0 px-3 py-1.5 bg-red-600 text-white font-bold text-xs rounded-lg hover:bg-red-700 transition-colors disabled:opacity-50 cursor-pointer flex items-center gap-1.5"
              >
                {removing ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Trash2 className="w-3 h-3" />
                )}
                Remove
              </button>
            </div>
          )}

          {error && (
            <div className="bg-red-50 border border-red-200 text-red-700 text-xs p-3 rounded-xl font-medium">
              {error}
            </div>
          )}

          {pendingMatch ? (
            (() => {
              const metaParts = [pendingMatch.format, pendingMatch.seasonYear]
                .filter(Boolean)
                .join(" · ");
              const showRomaji =
                pendingMatch.romajiTitle &&
                pendingMatch.romajiTitle.toLowerCase() !==
                  pendingMatch.title.toLowerCase();
              const isRenaming =
                pendingMatch.title.trim() !== item.show_name.trim();

              return (
                <div className="space-y-3 py-1">
                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 flex items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold text-slate-900">
                        {pendingMatch.title}
                      </p>
                      {showRomaji && (
                        <p className="text-xs text-slate-500 mt-0.5">
                          {pendingMatch.romajiTitle}
                        </p>
                      )}
                      {metaParts && (
                        <p className="text-[11px] font-medium text-slate-400 mt-1">
                          {metaParts}
                        </p>
                      )}
                    </div>
                    <span className="shrink-0 px-2.5 py-1 rounded-full bg-white border border-slate-200 text-xs font-bold text-slate-700">
                      {pendingMatch.episodes}{" "}
                      {pendingMatch.episodes === 1 ? "ep" : "eps"}
                    </span>
                  </div>

                  {isRenaming ? (
                    <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-900">
                      <p className="font-bold mb-0.5">
                        Confirm title update
                      </p>
                      <p className="leading-relaxed">
                        Renaming{" "}
                        <span className="font-bold">&quot;{item.show_name}&quot;</span>{" "}
                        →{" "}
                        <span className="font-bold">&quot;{pendingMatch.title}&quot;</span>.
                      </p>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500 px-1">
                      Save this AniList match and episode count for{" "}
                      <span className="font-bold text-slate-700">
                        {item.show_name}
                      </span>
                      ?
                    </p>
                  )}
                </div>
              );
            })()
          ) : (
            <>
              {searchError && (
                <div className="bg-amber-50 border border-amber-200 text-amber-900 text-xs p-3 rounded-xl font-medium">
                  {searchError}
                </div>
              )}

              {searching && (
                <div className="space-y-2 animate-pulse">
                  {[0, 1, 2, 3].map((idx) => (
                    <div
                      key={idx}
                      className="h-16 w-full rounded-xl bg-slate-100 border border-slate-100"
                    />
                  ))}
                </div>
              )}

              {!searching &&
                !searchError &&
                hasSearched &&
                results.length === 0 && (
                  <div className="py-10 text-center">
                    <p className="text-sm font-bold text-slate-900">
                      No matching anime found
                    </p>
                    <p className="text-xs text-slate-500 mt-1">
                      Try editing the search term to use the official English or
                      Romaji title.
                    </p>
                  </div>
                )}

              {!searching &&
                results.map((match) => {
                  const hasEpisodes =
                    typeof match.episodes === "number" && match.episodes > 0;
                  const metaParts = [match.format, match.seasonYear]
                    .filter(Boolean)
                    .join(" · ");
                  const showRomaji =
                    match.romajiTitle &&
                    match.romajiTitle.toLowerCase() !==
                      match.title.toLowerCase();

                  return (
                    <button
                      key={match.id}
                      type="button"
                      disabled={!hasEpisodes || savingId !== null || removing}
                      onClick={() => {
                        setPendingMatch(match);
                        setDuplicateConflict(null);
                        setError(null);
                      }}
                      className={`w-full text-left px-4 py-3 rounded-2xl border flex items-center justify-between gap-3 transition-colors ${
                        hasEpisodes
                          ? "bg-white border-slate-200 hover:border-slate-900 hover:bg-slate-50 cursor-pointer"
                          : "bg-slate-50 border-slate-100 opacity-60 cursor-not-allowed"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold text-slate-900 truncate">
                          {match.title}
                        </p>
                        {showRomaji && (
                          <p className="text-xs text-slate-500 truncate mt-0.5">
                            {match.romajiTitle}
                          </p>
                        )}
                        {metaParts && (
                          <p className="text-[11px] font-medium text-slate-400 mt-0.5">
                            {metaParts}
                          </p>
                        )}
                      </div>

                      <div className="shrink-0 flex items-center gap-2">
                        {hasEpisodes ? (
                          <span className="px-2.5 py-1 rounded-full bg-slate-100 border border-slate-200 text-xs font-bold text-slate-700">
                            {match.episodes}{" "}
                            {match.episodes === 1 ? "ep" : "eps"}
                          </span>
                        ) : (
                          <span className="px-2.5 py-1 rounded-full bg-slate-100 border border-slate-200 text-[11px] font-bold text-slate-500">
                            Episodes unknown
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-100 bg-slate-50/50 flex items-center justify-end gap-2">
          {pendingMatch ? (
            <>
              <button
                type="button"
                onClick={() => {
                  setPendingMatch(null);
                  setError(null);
                  setDuplicateConflict(null);
                }}
                disabled={savingId !== null || removing}
                className="mr-auto px-4 py-2 bg-white border border-slate-200 text-slate-700 font-bold text-sm rounded-xl hover:bg-slate-50 transition-colors disabled:opacity-40 cursor-pointer flex items-center gap-1.5"
              >
                <ArrowLeft className="w-4 h-4" />
                Back
              </button>
              <button
                type="button"
                onClick={() => handleSelectMatch(pendingMatch)}
                disabled={savingId !== null || removing}
                className="px-4 py-2 bg-slate-900 text-white font-bold text-sm rounded-xl hover:bg-slate-800 transition-colors disabled:opacity-50 cursor-pointer flex items-center gap-2"
              >
                {savingId !== null && (
                  <Loader2 className="w-4 h-4 animate-spin" />
                )}
                Confirm Match
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onClose}
              disabled={savingId !== null || removing}
              className="px-4 py-2 bg-white border border-slate-200 text-slate-700 font-bold text-sm rounded-xl hover:bg-slate-50 transition-colors disabled:opacity-40 cursor-pointer"
            >
              Cancel
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
