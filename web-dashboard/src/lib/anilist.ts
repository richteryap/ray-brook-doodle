import { normalizeTitle } from "@/utils/mediaParser";
import {
  type ActiveShowRef,
  needsScheduleFetch,
  type WeeklyScheduleCacheEntry,
  type WeeklyScheduleStatus,
} from "@/utils/weeklySchedule";

export const WEEKLY_SCHEDULE_CACHE_KEY = "raybrook_weekly_schedule_cache";

const BATCH_SIZE = 6;

const ROMAN_NUMERALS: Record<string, string> = {
  i: "1",
  ii: "2",
  iii: "3",
  iv: "4",
  v: "5",
  vi: "6",
  vii: "7",
  viii: "8",
  ix: "9",
  x: "10",
};

const VALID_WEEKLY_STATUSES: ReadonlySet<string> = new Set([
  "RELEASING",
  "FINISHED",
  "HIATUS",
  "NOT_YET_RELEASED",
  "CANCELLED",
]);

interface AniListScheduleMedia {
  id?: number | null;
  title?: {
    english?: string | null;
    romaji?: string | null;
    native?: string | null;
  } | null;
  synonyms?: string[] | null;
  status?: string | null;
  episodes?: number | null;
  nextAiringEpisode?: {
    episode?: number | null;
    airingAt?: number | null;
  } | null;
}

interface ScheduleBatchItem {
  normKey: string;
  showName: string;
  query: string;
}

function toWeeklyStatus(rawStatus: string | null | undefined): WeeklyScheduleStatus {
  const upper = (rawStatus || "").toUpperCase();
  return VALID_WEEKLY_STATUSES.has(upper)
    ? (upper as WeeklyScheduleStatus)
    : "HIATUS";
}

/**
 * Strips diacritics / accent marks (e.g. é -> e, ō -> o) using Unicode NFD decomposition.
 * Essential for AniList search queries which fail on accented characters.
 */
export function stripDiacritics(text: string | null | undefined): string {
  if (!text) return "";
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

/**
 * Cleans queries before dispatching to AniList.
 * Strips diacritics, normalizes quotes to ASCII, and formats ordinals to "Season N".
 */
export function cleanSearchQuery(title: string): string {
  if (!title) return "";
  return stripDiacritics(title)
    .replace(/[\u2018\u2019`´']/g, "'")
    .replace(/\b(\d+)(st|nd|rd|th)\s+season\b/gi, "Season $1")
    .replace(
      /\bseason\s+(x|ix|viii|vii|vi|v|iv|iii|ii|i)\b/gi,
      (_, r: string) => `Season ${ROMAN_NUMERALS[r.toLowerCase()] || r}`,
    )
    .trim();
}

export function findCanonicalMedia(
  mediaList: AniListScheduleMedia[],
  searchTitle: string,
): AniListScheduleMedia {
  const targetNorm = normalizeTitle(searchTitle);
  const exact = mediaList.find((m) => {
    const candidates = [
      m.title?.english,
      m.title?.romaji,
      m.title?.native,
      ...(m.synonyms || []),
    ].filter((c): c is string => Boolean(c));
    return candidates.some((c) => normalizeTitle(c) === targetNorm);
  });
  return exact || mediaList[0];
}

export function loadWeeklyScheduleCache(): Record<string, WeeklyScheduleCacheEntry> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(WEEKLY_SCHEDULE_CACHE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, WeeklyScheduleCacheEntry>)
      : {};
  } catch {
    return {};
  }
}

function saveWeeklyScheduleCache(
  cache: Record<string, WeeklyScheduleCacheEntry>,
): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(WEEKLY_SCHEDULE_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // Ignore storage quota or private-browsing errors
  }
}

async function fetchWeeklyScheduleBatch(
  items: ScheduleBatchItem[],
): Promise<{
  ok: boolean;
  data: Record<string, { media?: AniListScheduleMedia[] }> | null;
}> {
  if (items.length === 0) return { ok: true, data: {} };

  const varDefs = items.map((_, i) => `$q${i}: String`).join(", ");
  const fields = items
    .map(
      (_, i) => `
        s${i}: Page(page: 1, perPage: 6) {
          media(search: $q${i}, type: ANIME, sort: SEARCH_MATCH) {
            id
            title { english romaji native }
            synonyms
            status
            episodes
            nextAiringEpisode { episode airingAt }
          }
        }
      `,
    )
    .join("\n");

  const variables: Record<string, string> = {};
  items.forEach((item, i) => {
    variables[`q${i}`] = item.query;
  });

  try {
    const response = await fetch("/api/anilist", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        query: `query (${varDefs}) {\n${fields}\n}`,
        variables,
      }),
    });

    if (!response.ok) {
      return { ok: false, data: null };
    }

    const json = (await response.json()) as {
      data?: Record<string, { media?: AniListScheduleMedia[] }>;
    };
    if (!json?.data) {
      return { ok: false, data: null };
    }

    return { ok: true, data: json.data };
  } catch {
    return { ok: false, data: null };
  }
}

export async function syncWeeklySchedules(
  shows: ActiveShowRef[],
  options?: { forceRefresh?: boolean },
): Promise<{
  cache: Record<string, WeeklyScheduleCacheEntry>;
  isOffline: boolean;
  fetchedCount: number;
}> {
  if (typeof window === "undefined") {
    return { cache: {}, isOffline: false, fetchedCount: 0 };
  }

  const nowMs = Date.now();
  const nextCache = loadWeeklyScheduleCache();
  let cacheDirty = false;
  let fetchedCount = 0;

  // 1. Deduplicate active shows by normalized title key
  const uniqueShows = new Map<string, ActiveShowRef>();
  for (const show of shows) {
    if (!show?.show_name) continue;
    const normKey = normalizeTitle(show.show_name);
    if (!normKey || uniqueShows.has(normKey)) continue;
    uniqueShows.set(normKey, show);
  }

  // 2. Determine which shows need fetching
  const toFetch: ScheduleBatchItem[] = [];
  for (const [normKey, show] of uniqueShows.entries()) {
    const existing = nextCache[normKey];
    if (!needsScheduleFetch(existing, nowMs, Boolean(options?.forceRefresh))) {
      continue;
    }

    toFetch.push({
      normKey,
      showName: show.show_name,
      query: cleanSearchQuery(show.show_name),
    });
  }

  if (toFetch.length === 0) {
    return { cache: nextCache, isOffline: false, fetchedCount: 0 };
  }

  // 3. Offline guard before dispatching network batches
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { cache: nextCache, isOffline: true, fetchedCount: 0 };
  }

  // 4. Batched GraphQL alias queries (6 shows per POST)
  for (let i = 0; i < toFetch.length; i += BATCH_SIZE) {
    const batch = toFetch.slice(i, i + BATCH_SIZE);
    const res = await fetchWeeklyScheduleBatch(batch);

    // Rate limit / 5xx / network error: bail cleanly without poisoning cache
    if (!res.ok || !res.data) {
      break;
    }

    const mediaByKey = new Map<string, AniListScheduleMedia[]>();
    const curlyRetryItems: ScheduleBatchItem[] = [];

    batch.forEach((item, idx) => {
      const mediaList = res.data?.[`s${idx}`]?.media || [];
      mediaByKey.set(item.normKey, mediaList);
      if (mediaList.length === 0 && /['\u2018\u2019`´]/.test(item.showName)) {
        curlyRetryItems.push({
          ...item,
          query: cleanSearchQuery(item.showName).replace(/'/g, "’"),
        });
      }
    });

    // 5. Single batched curly-apostrophe fallback for misses
    let retryFailed = false;
    if (curlyRetryItems.length > 0) {
      const retryRes = await fetchWeeklyScheduleBatch(curlyRetryItems);
      if (retryRes.ok && retryRes.data) {
        curlyRetryItems.forEach((item, idx) => {
          const fallbackList = retryRes.data?.[`s${idx}`]?.media || [];
          if (fallbackList.length > 0) {
            mediaByKey.set(item.normKey, fallbackList);
          }
        });
      } else {
        retryFailed = true;
      }
    }

    for (const item of batch) {
      const mediaList = mediaByKey.get(item.normKey) || [];
      if (mediaList.length > 0) {
        const media = findCanonicalMedia(mediaList, item.showName);
        const status = toWeeklyStatus(media.status);
        const prev = nextCache[item.normKey];
        const nextEp = media.nextAiringEpisode?.episode ?? null;
        const nextAt = media.nextAiringEpisode?.airingAt ?? null;
        const wasAiring = status === "RELEASING" || Boolean(prev?.wasAiring);

        nextCache[item.normKey] = {
          anilistId: media.id ?? null,
          status,
          totalEpisodes: media.episodes ?? prev?.totalEpisodes ?? null,
          nextEpisode: nextEp,
          nextAiringAt: nextAt,
          lastAiringAt: nextAt ?? prev?.lastAiringAt ?? null,
          wasAiring,
          checkedAt: nowMs,
        };
        cacheDirty = true;
        fetchedCount += 1;
      } else {
        // Do not poison cache if the curly-apostrophe retry failed due to HTTP/network error
        const wasRetried = curlyRetryItems.some((r) => r.normKey === item.normKey);
        if (wasRetried && retryFailed) {
          continue;
        }
        const prev = nextCache[item.normKey];
        nextCache[item.normKey] = {
          anilistId: prev?.anilistId ?? null,
          status: "NOT_FOUND",
          totalEpisodes: prev?.totalEpisodes ?? null,
          nextEpisode: null,
          nextAiringAt: null,
          lastAiringAt: prev?.lastAiringAt ?? null,
          wasAiring: Boolean(prev?.wasAiring),
          checkedAt: nowMs,
        };
        cacheDirty = true;
        fetchedCount += 1;
      }
    }
  }

  if (cacheDirty) {
    saveWeeklyScheduleCache(nextCache);
  }

  return { cache: nextCache, isOffline: false, fetchedCount };
}

export interface AniListSearchMatch {
  id: number;
  title: string;
  romajiTitle: string;
  nativeTitle: string;
  episodes: number | null;
  status: string;
  seasonYear: number | null;
  format: string | null;
}

interface AniListSearchMediaRaw {
  id?: number | null;
  title?: {
    english?: string | null;
    romaji?: string | null;
    native?: string | null;
  } | null;
  episodes?: number | null;
  status?: string | null;
  seasonYear?: number | null;
  format?: string | null;
}

export interface AniListSearchResponse {
  results: AniListSearchMatch[];
  error: string | null;
}

const RATE_LIMIT_ERROR =
  "AniList rate limit reached — please wait a moment and try again.";
const NETWORK_ERROR =
  "Offline or network error — couldn't reach AniList.";

async function fetchAnimeSearchPage(
  search: string,
  signal?: AbortSignal,
): Promise<{
  ok: boolean;
  media: AniListSearchMediaRaw[];
  error: string | null;
  aborted?: boolean;
}> {
  try {
    const response = await fetch("/api/anilist", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        query: `query ($search: String) {
          Page(page: 1, perPage: 10) {
            media(search: $search, type: ANIME, sort: SEARCH_MATCH, status_in: [FINISHED, RELEASING, HIATUS]) {
              id
              title { english romaji native }
              episodes
              status
              seasonYear
              format
            }
          }
        }`,
        variables: { search },
      }),
      signal,
    });

    if (!response.ok) {
      return {
        ok: false,
        media: [],
        error: response.status === 429 ? RATE_LIMIT_ERROR : NETWORK_ERROR,
      };
    }

    const json = (await response.json()) as {
      data?: { Page?: { media?: AniListSearchMediaRaw[] } };
      errors?: unknown[];
    };

    if (
      !json?.data?.Page?.media ||
      (Array.isArray(json.errors) && json.errors.length > 0)
    ) {
      return { ok: false, media: [], error: NETWORK_ERROR };
    }

    return { ok: true, media: json.data.Page.media, error: null };
  } catch (err: unknown) {
    if (
      signal?.aborted ||
      (err instanceof Error && err.name === "AbortError")
    ) {
      return { ok: false, media: [], error: null, aborted: true };
    }
    return { ok: false, media: [], error: NETWORK_ERROR };
  }
}

export function formatMediaFormat(
  rawFormat: string | null | undefined,
): string | null {
  if (!rawFormat) return null;
  switch (rawFormat.toUpperCase()) {
    case "TV":
      return "TV";
    case "TV_SHORT":
      return "TV Short";
    case "MOVIE":
      return "Movie";
    case "ONA":
      return "Ona";
    case "OVA":
      return "Ova";
    case "SPECIAL":
      return "Special";
    case "MUSIC":
      return "Music";
    default:
      return (
        rawFormat.charAt(0).toUpperCase() + rawFormat.slice(1).toLowerCase()
      );
  }
}

function mapAniListSearchMatches(
  media: AniListSearchMediaRaw[],
): AniListSearchMatch[] {
  return media
    .filter((m): m is AniListSearchMediaRaw & { id: number } =>
      typeof m.id === "number",
    )
    .map((m) => {
      const english = m.title?.english?.trim() || "";
      const romaji = m.title?.romaji?.trim() || "";
      const native = m.title?.native?.trim() || "";
      const episodes =
        typeof m.episodes === "number" &&
        Number.isInteger(m.episodes) &&
        m.episodes > 0
          ? m.episodes
          : null;

      return {
        id: m.id,
        title: english || romaji || native || "Untitled",
        romajiTitle: romaji,
        nativeTitle: native,
        episodes,
        status: m.status || "UNKNOWN",
        seasonYear: typeof m.seasonYear === "number" ? m.seasonYear : null,
        format: formatMediaFormat(m.format),
      };
    });
}

/**
 * Searches AniList anime titles via the Next.js `/api/anilist` rewrite,
 * returning both matched results and a user-facing error message for
 * rate limits (`429`) or offline/network failures. Never throws uncaught exceptions.
 */
export async function searchAnimeTitlesWithStatus(
  query: string,
  signal?: AbortSignal,
): Promise<AniListSearchResponse> {
  try {
    const trimmed = query.trim();
    if (!trimmed) return { results: [], error: null };
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      return { results: [], error: NETWORK_ERROR };
    }

    const cleaned = cleanSearchQuery(trimmed);
    if (!cleaned) return { results: [], error: null };

    let result = await fetchAnimeSearchPage(cleaned, signal);
    if (signal?.aborted || result.aborted) {
      return { results: [], error: null };
    }

    if (
      result.ok &&
      result.media.length === 0 &&
      /['\u2018\u2019`´]/.test(trimmed)
    ) {
      const curlyQuery = cleaned.replace(/'/g, "\u2019");
      if (curlyQuery !== cleaned) {
        result = await fetchAnimeSearchPage(curlyQuery, signal);
        if (signal?.aborted || result.aborted) {
          return { results: [], error: null };
        }
      }
    }

    if (!result.ok) {
      return { results: [], error: result.error || NETWORK_ERROR };
    }

    return {
      results: mapAniListSearchMatches(result.media),
      error: null,
    };
  } catch {
    return { results: [], error: NETWORK_ERROR };
  }
}

/**
 * Searches AniList anime titles via the Next.js `/api/anilist` rewrite.
 * Reuses `cleanSearchQuery` and retries once with curly apostrophes on 0 results.
 * Never throws uncaught exceptions.
 */
export async function searchAnimeTitles(
  query: string,
  signal?: AbortSignal,
): Promise<AniListSearchMatch[]> {
  const { results } = await searchAnimeTitlesWithStatus(query, signal);
  return results;
}
