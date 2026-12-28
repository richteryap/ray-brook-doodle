"use client";

import { useState, useEffect } from "react";
import { X, Search, Loader2 } from "lucide-react";
import { supabase } from "@/lib/supabase";
import {
  searchAnimeTitlesWithStatus,
  type AniListSearchMatch,
} from "@/lib/anilist";

export interface LibraryMatchModalProps {
  item: { id: string; show_name: string } | null;
  userId: string;
  onClose: () => void;
  onMatched: (
    id: string,
    totalEpisodes: number,
    checkedAt: string,
    mediaFormat: string | null,
  ) => void;
}

const DEBOUNCE_MS = 350;

function isMissingOptionalColumnError(
  err: { code?: string | null; message?: string | null } | null | undefined,
): boolean {
  if (!err) return false;
  return (
    err.code === "42703" ||
    /metadata_checked_at|media_format|metadata_needs_review/i.test(
      err.message || "",
    )
  );
}

export default function LibraryMatchModal({
  item,
  userId,
  onClose,
  onMatched,
}: LibraryMatchModalProps) {
  const itemId = item?.id ?? null;
  const itemShowName = item?.show_name ?? "";

  const [query, setQuery] = useState("");
  const [results, setResults] = useState<AniListSearchMatch[]>([]);
  const [searching, setSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (itemId) {
      setQuery(itemShowName);
      setResults([]);
      setSearching(false);
      setHasSearched(false);
      setSearchError(null);
      setSavingId(null);
      setError(null);
    }
  }, [itemId, itemShowName]);

  useEffect(() => {
    if (!itemId) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && savingId === null) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [itemId, savingId, onClose]);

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
    if (match.episodes === null || match.episodes <= 0) return;

    setSavingId(match.id);
    setError(null);
    const nowIso = new Date().toISOString();

    try {
      let result = await supabase
        .from("active_shows")
        .update({
          total_episodes: match.episodes,
          latest_episode: match.episodes,
          metadata_checked_at: nowIso,
          media_format: match.format ?? "",
          metadata_needs_review: false,
        })
        .eq("user_id", userId)
        .eq("id", item.id)
        .eq("is_archived", true);

      if (result.error && isMissingOptionalColumnError(result.error)) {
        result = await supabase
          .from("active_shows")
          .update({
            total_episodes: match.episodes,
            latest_episode: match.episodes,
            metadata_checked_at: nowIso,
            media_format: match.format ?? "",
          })
          .eq("user_id", userId)
          .eq("id", item.id)
          .eq("is_archived", true);
      }

      if (result.error && isMissingOptionalColumnError(result.error)) {
        result = await supabase
          .from("active_shows")
          .update({
            total_episodes: match.episodes,
            latest_episode: match.episodes,
            metadata_checked_at: nowIso,
          })
          .eq("user_id", userId)
          .eq("id", item.id)
          .eq("is_archived", true);
      }

      if (result.error && isMissingOptionalColumnError(result.error)) {
        result = await supabase
          .from("active_shows")
          .update({
            total_episodes: match.episodes,
            latest_episode: match.episodes,
          })
          .eq("user_id", userId)
          .eq("id", item.id)
          .eq("is_archived", true);
      }

      if (result.error) {
        throw new Error(
          result.error.message || "Failed to update episode count.",
        );
      }

      onMatched(item.id, match.episodes, nowIso, match.format ?? null);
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

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && savingId === null) {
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
              Matching{" "}
              <span className="font-bold text-slate-700">{item.show_name}</span>
              {" · "}Searching won&apos;t rename your saved title
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={savingId !== null}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition-colors disabled:opacity-40 cursor-pointer shrink-0"
            aria-label="Close match modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Search Input */}
        <div className="px-6 pt-4 pb-3 border-b border-slate-100">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search AniList title..."
              autoFocus
              className="w-full pl-10 pr-9 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-900 font-medium focus:outline-none focus:border-slate-900 focus:ring-1 focus:ring-slate-900 transition-all"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Clear search"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Results Body */}
        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-2.5">
          {error && (
            <div className="bg-red-50 border border-red-200 text-red-700 text-xs p-3 rounded-xl font-medium">
              {error}
            </div>
          )}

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

          {!searching && !searchError && hasSearched && results.length === 0 && (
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
              const isSaving = savingId === match.id;
              const metaParts = [match.format, match.seasonYear]
                .filter(Boolean)
                .join(" · ");
              const showRomaji =
                match.romajiTitle &&
                match.romajiTitle.toLowerCase() !== match.title.toLowerCase();

              return (
                <button
                  key={match.id}
                  type="button"
                  disabled={!hasEpisodes || savingId !== null}
                  onClick={() => handleSelectMatch(match)}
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
                    {isSaving ? (
                      <Loader2 className="w-4 h-4 animate-spin text-slate-900" />
                    ) : hasEpisodes ? (
                      <span className="px-2.5 py-1 rounded-full bg-slate-100 border border-slate-200 text-xs font-bold text-slate-700">
                        {match.episodes} {match.episodes === 1 ? "ep" : "eps"}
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
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-100 bg-slate-50/50 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            disabled={savingId !== null}
            className="px-4 py-2 bg-white border border-slate-200 text-slate-700 font-bold text-sm rounded-xl hover:bg-slate-50 transition-colors disabled:opacity-40 cursor-pointer"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
