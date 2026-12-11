import AsyncStorage from "@react-native-async-storage/async-storage";
import NetInfo from "@react-native-community/netinfo";
import {
  ActiveShowRef,
  needsScheduleFetch,
  WeeklyScheduleCacheEntry,
  WeeklyScheduleStatus,
} from "./weeklySchedule";

export interface AniListMediaData {
  id: number;
  englishTitle: string;
  nativeTitle: string;
  romajiTitle: string;
  description: string;
  episodes: number | null;
  status: string;
  airedPeriod: string;
  studio: string;
  source: string;
  genres: string[];
  coverImageUrl: string | null;
  format: string | null;
  season: string | null;
  seasonYear: number | null;
  premiered: string | null;
}

interface CacheEntry {
  data: AniListMediaData;
  lastVisited: number;
}

// 5 weeks in milliseconds: 5 weeks * 7 days * 24 hours * 60 mins * 60 secs * 1000 ms
const CACHE_TTL_MS = 5 * 7 * 24 * 60 * 60 * 1000;
const CACHE_KEY_PREFIX = "@anilist_cache_";
const CACHE_INDEX_KEY = "@anilist_cache_index";
const FORMAT_CACHE_PREFIX = "@anilist_format_";
export const WEEKLY_SCHEDULE_CACHE_KEY = "@weekly_release_cache";

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"
];

function formatAniListDate(dateObj: { year?: number; month?: number; day?: number } | null | undefined): string | null {
  if (!dateObj || !dateObj.year) return null;
  const month = dateObj.month ? MONTH_NAMES[dateObj.month - 1] : null;
  const day = dateObj.day ? `${dateObj.day}, ` : "";
  if (month) {
    return `${month} ${day}${dateObj.year}`;
  }
  return `${dateObj.year}`;
}

function formatStatus(status: string | null | undefined): string {
  if (!status) return "Unknown";
  switch (status.toUpperCase()) {
    case "FINISHED":
      return "Finished Airing";
    case "RELEASING":
      return "Currently Airing";
    case "NOT_YET_RELEASED":
      return "Not Yet Aired";
    case "CANCELLED":
      return "Cancelled";
    case "HIATUS":
      return "On Hiatus";
    default:
      return status.charAt(0).toUpperCase() + status.slice(1).toLowerCase();
  }
}

function formatSource(source: string | null | undefined): string {
  if (!source) return "Original";
  return source
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(" ");
}

/**
 * Strips diacritics / accent marks (e.g. é -> e, ō -> o) using Unicode NFD decomposition.
 * Essential for AniList search queries which fail on accented characters.
 */
export function stripDiacritics(text: string | null | undefined): string {
  if (!text) return "";
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

const ROMAN_NUMERALS: Record<string, string> = {
  i: "1", ii: "2", iii: "3", iv: "4", v: "5",
  vi: "6", vii: "7", viii: "8", ix: "9", x: "10",
};

/**
 * Normalizes synonymous season phrasing (e.g. '2nd Season' -> 'season 2', 'Season II' -> 'season 2', 'S2' -> 'season 2')
 * for consistent internal comparison without altering artistic standalone titles (e.g. 'Tanya the Evil II', 'Mob Psycho 100 II').
 */
export function normalizeSeason(str: string): string {
  if (!str) return "";
  return str
    .replace(
      /\bseason\s+(x|ix|viii|vii|vi|v|iv|iii|ii|i)\b/gi,
      (_, r) => `season ${ROMAN_NUMERALS[r.toLowerCase()] || r}`
    )
    .replace(/\b(\d+)(st|nd|rd|th)\s+season\b/gi, "season $1")
    .replace(/\bseason\s*[-_.]?\s*0*(\d+)\b/gi, "season $1")
    .replace(/\bs0*(\d+)\b/gi, "season $1");
}

/**
 * Standardizes title strings for consistent matching across AniList and scraped sites.
 * Normalizes diacritics/accents, synonymous season phrasing, unicode quotes,
 * collapses multiple spaces, and converts to lowercase.
 */
export function normalizeTitle(title: string | null | undefined): string {
  if (!title) return "";
  const stripped = stripDiacritics(title)
    .toLowerCase()
    .replace(/[\u2018\u2019`´']/g, "'")
    .replace(/[\u201C\u201D"]/g, '"')
    .replace(/\s+/g, " ")
    .trim();

  return normalizeSeason(stripped).replace(/\s+/g, " ").trim();
}

/**
 * Cleans queries before dispatching to AniList.
 * Strips diacritics, normalizes quotes to ASCII, and formats ordinals to "Season N"
 * which AniList's search engine ranks higher and more reliably.
 */
export function cleanSearchQuery(title: string): string {
  if (!title) return "";
  return stripDiacritics(title)
    .replace(/[\u2018\u2019`´']/g, "'")
    .replace(/\b(\d+)(st|nd|rd|th)\s+season\b/gi, "Season $1")
    .replace(
      /\bseason\s+(x|ix|viii|vii|vi|v|iv|iii|ii|i)\b/gi,
      (_, r) => `Season ${ROMAN_NUMERALS[r.toLowerCase()] || r}`
    )
    .trim();
}

export function formatFormat(rawFormat: string | null | undefined): string | null {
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
      return rawFormat.charAt(0).toUpperCase() + rawFormat.slice(1).toLowerCase();
  }
}

export function formatSeason(
  season: string | null | undefined,
  seasonYear: number | null | undefined,
  startDate?: { year?: number; month?: number } | null
): string | null {
  if (season && seasonYear) {
    const s = season.charAt(0).toUpperCase() + season.slice(1).toLowerCase();
    return `${s} ${seasonYear}`;
  }
  const year = seasonYear || startDate?.year;
  if (!year) return null;
  if (startDate?.month) {
    const m = startDate.month;
    let s = "Winter";
    if (m >= 4 && m <= 6) s = "Spring";
    else if (m >= 7 && m <= 9) s = "Summer";
    else if (m >= 10 && m <= 12) s = "Fall";
    return `${s} ${year}`;
  }
  return `${year}`;
}

function findCanonicalMedia(mediaList: any[], searchTitle: string): any {
  const targetNorm = normalizeTitle(searchTitle);
  const exact = mediaList.find((m: any) => {
    const candidates = [
      m.title?.english,
      m.title?.romaji,
      m.title?.native,
      ...(m.synonyms || []),
    ].filter(Boolean);
    return candidates.some((c: string) => normalizeTitle(c) === targetNorm);
  });
  return exact || mediaList[0];
}

function cleanDescription(rawText: string | null | undefined): string {
  if (!rawText) return "No synopsis available.";
  return rawText
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/?[^>]+(>|$)/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Prunes expired entries from AsyncStorage
 */
async function pruneExpiredCache(): Promise<void> {
  try {
    const indexRaw = await AsyncStorage.getItem(CACHE_INDEX_KEY);
    if (!indexRaw) return;

    const ids: string[] = JSON.parse(indexRaw);
    const now = Date.now();
    const remainingIds: string[] = [];

    for (const id of ids) {
      const entryKey = `${CACHE_KEY_PREFIX}${id}`;
      const entryRaw = await AsyncStorage.getItem(entryKey);
      if (entryRaw) {
        try {
          const entry: CacheEntry = JSON.parse(entryRaw);
          if (now - entry.lastVisited < CACHE_TTL_MS) {
            remainingIds.push(id);
          } else {
            await AsyncStorage.removeItem(entryKey);
          }
        } catch {
          await AsyncStorage.removeItem(entryKey);
        }
      }
    }

    await AsyncStorage.setItem(CACHE_INDEX_KEY, JSON.stringify(remainingIds));
  } catch (error) {
    console.warn("Failed to prune expired AniList cache:", error);
  }
}

async function recordCacheKey(id: string): Promise<void> {
  try {
    const indexRaw = await AsyncStorage.getItem(CACHE_INDEX_KEY);
    const ids: string[] = indexRaw ? JSON.parse(indexRaw) : [];
    if (!ids.includes(id)) {
      ids.push(id);
      await AsyncStorage.setItem(CACHE_INDEX_KEY, JSON.stringify(ids));
    }
  } catch (error) {
    console.warn("Failed to update cache index:", error);
  }
}

export type FetchTitleDetailsResult =
  | { success: true; data: AniListMediaData; isFromCache: boolean }
  | { success: false; error: "offline" | "not_found" | "failed"; message: string };

/**
 * Loads AniList details for a show with a 5-week rolling offline cache.
 * If cached, resets the 5-week expiration countdown.
 */
export async function getTitleDetails(
  showId: string,
  searchTitle: string,
  forceRefresh = false
): Promise<FetchTitleDetailsResult> {
  const normKey = normalizeTitle(searchTitle) || showId;
  const cacheKey = `${CACHE_KEY_PREFIX}${normKey}`;

  // 1. Check local cache first (offline-first)
  if (!forceRefresh) {
    try {
      const cachedRaw = await AsyncStorage.getItem(cacheKey);
      if (cachedRaw) {
        const entry: CacheEntry = JSON.parse(cachedRaw);
        const age = Date.now() - entry.lastVisited;

        if (age < CACHE_TTL_MS) {
          // Reset countdown on access (rolling TTL)
          entry.lastVisited = Date.now();
          AsyncStorage.setItem(cacheKey, JSON.stringify(entry)).catch(() => {});

          return { success: true, data: entry.data, isFromCache: true };
        } else {
          // Cache expired
          AsyncStorage.removeItem(cacheKey).catch(() => {});
        }
      }
    } catch (e) {
      console.warn("Error reading title cache:", e);
    }
  }

  // 2. Cache miss or forced refresh: Check network
  const netState = await NetInfo.fetch();
  if (!netState.isConnected) {
    return {
      success: false,
      error: "offline",
      message: "You're offline. Connect to the internet to load details from AniList.",
    };
  }

  // 3. Fetch from AniList GraphQL (quote-resilient)
  try {
    const fetchAniListMedia = async (q: string) => {
      const response = await fetch("https://graphql.anilist.co", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          query: `
            query ($search: String) {
              Page(page: 1, perPage: 8) {
                media(search: $search, type: ANIME, sort: SEARCH_MATCH) {
                  id
                  title {
                    english
                    native
                    romaji
                  }
                  synonyms
                  description(asHtml: false)
                  episodes
                  status
                  format
                  season
                  seasonYear
                  startDate {
                    year
                    month
                    day
                  }
                  endDate {
                    year
                    month
                    day
                  }
                  studios(isMain: true) {
                    nodes {
                      name
                    }
                  }
                  source
                  genres
                  coverImage {
                    large
                  }
                }
              }
            }
          `,
          variables: { search: q },
        }),
      });

      if (!response.ok) return null;
      const json = await response.json();
      return (json?.data?.Page?.media as any[]) || [];
    };

    // 3a. Try query with stripped diacritics, season normalization, and ASCII apostrophes
    const asciiQuery = cleanSearchQuery(searchTitle);
    let mediaList = await fetchAniListMedia(asciiQuery);

    // 3b. Fallback: If 0 results and title had quotes, try with curly apostrophes
    if ((!mediaList || mediaList.length === 0) && /['\u2018\u2019`´]/.test(searchTitle)) {
      const curlyQuery = cleanSearchQuery(searchTitle).replace(/'/g, "’");
      const fallbackList = await fetchAniListMedia(curlyQuery);
      if (fallbackList && fallbackList.length > 0) {
        mediaList = fallbackList;
      }
    }

    if (!mediaList || mediaList.length === 0) {
      return {
        success: false,
        error: "not_found",
        message: `Could not find anime matching "${searchTitle}" on AniList.`,
      };
    }

    // 3c. Match canonical media item using normalized titles & official synonyms
    const media = findCanonicalMedia(mediaList, searchTitle);

    const startStr = formatAniListDate(media.startDate);
    const endStr = formatAniListDate(media.endDate);
    let airedPeriod = "Broadcast dates unavailable";
    if (startStr && endStr) {
      airedPeriod = `${startStr} to ${endStr}`;
    } else if (startStr) {
      airedPeriod = `${startStr} to Present`;
    }

    const studioName = media.studios?.nodes?.[0]?.name || "Independent / Unknown";
    const formattedFormat = formatFormat(media.format);
    const premiered = formatSeason(media.season, media.seasonYear, media.startDate);

    const data: AniListMediaData = {
      id: media.id,
      englishTitle: media.title?.english || media.title?.romaji || searchTitle,
      nativeTitle: media.title?.native || "",
      romajiTitle: media.title?.romaji || "",
      description: cleanDescription(media.description),
      episodes: media.episodes || null,
      status: formatStatus(media.status),
      airedPeriod,
      studio: studioName,
      source: formatSource(media.source),
      genres: media.genres || [],
      coverImageUrl: media.coverImage?.large || null,
      format: formattedFormat,
      season: media.season
        ? media.season.charAt(0).toUpperCase() + media.season.slice(1).toLowerCase()
        : null,
      seasonYear: media.seasonYear || null,
      premiered,
    };

    // 4. Save to cache with rolling timestamp
    const entry: CacheEntry = {
      data,
      lastVisited: Date.now(),
    };

    await AsyncStorage.setItem(cacheKey, JSON.stringify(entry));
    if (formattedFormat) {
      AsyncStorage.setItem(`${FORMAT_CACHE_PREFIX}${showId}`, formattedFormat).catch(() => {});
      AsyncStorage.setItem(`${FORMAT_CACHE_PREFIX}${normKey}`, formattedFormat).catch(() => {});
    }
    recordCacheKey(normKey);

    // Prune expired cache in background
    pruneExpiredCache().catch(() => {});

    return { success: true, data, isFromCache: false };
  } catch (err: any) {
    return {
      success: false,
      error: "failed",
      message: err?.message || "Failed to communicate with AniList.",
    };
  }
}

export interface AniListSearchResult {
  id: number;
  title: string;
  romajiTitle: string;
  nativeTitle: string;
  synonyms: string[];
  coverImageUrl: string | null;
  episodes: number | null;
  format: string | null;
  seasonYear: number | null;
  status: string;
  rawStatus: string;
  isAddable: boolean;
}

export async function searchAnimeTitles(query: string): Promise<AniListSearchResult[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const netState = await NetInfo.fetch();
  if (!netState.isConnected) return [];

  try {
    const fetchPage = async (q: string) => {
      const response = await fetch("https://graphql.anilist.co", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          query: `
            query ($search: String) {
              Page(page: 1, perPage: 8) {
                media(search: $search, type: ANIME, status_in: [RELEASING, FINISHED, HIATUS], sort: SEARCH_MATCH) {
                  id
                  title {
                    english
                    romaji
                    native
                  }
                  synonyms
                  coverImage {
                    medium
                    large
                  }
                  episodes
                  format
                  seasonYear
                  status
                }
              }
            }
          `,
          variables: { search: q },
        }),
      });

      if (!response.ok) return [];
      const json = await response.json();
      return (json?.data?.Page?.media as any[]) || [];
    };

    const asciiQuery = cleanSearchQuery(trimmed);
    let mediaList = await fetchPage(asciiQuery);

    if (mediaList.length === 0 && /['\u2018\u2019`´]/.test(trimmed)) {
      const curlyQuery = cleanSearchQuery(trimmed).replace(/'/g, "’");
      const fallbackList = await fetchPage(curlyQuery);
      if (fallbackList.length > 0) {
        mediaList = fallbackList;
      }
    }

    return mediaList.map((m: any) => {
      const rawStatus = (m.status || "").toUpperCase();
      const isAddable =
        rawStatus === "RELEASING" ||
        rawStatus === "FINISHED" ||
        rawStatus === "HIATUS";

      return {
        id: m.id,
        title: m.title?.english || m.title?.romaji || trimmed,
        romajiTitle: m.title?.romaji || "",
        nativeTitle: m.title?.native || "",
        synonyms: m.synonyms || [],
        coverImageUrl: m.coverImage?.medium || m.coverImage?.large || null,
        episodes: m.episodes || null,
        format: m.format || null,
        seasonYear: m.seasonYear || null,
        status: formatStatus(m.status),
        rawStatus,
        isAddable,
      };
    });
  } catch (err) {
    console.warn("AniList search error:", err);
    return [];
  }
}

export interface EpisodeAiringCheck {
  isAired: boolean;
  maxAiredEpisode: number | null;
  reason?: string;
}

/**
 * Checks whether a specific episode of an anime has actually aired.
 * Uses AniList's nextAiringEpisode schedule for ongoing shows and
 * total episodes count for finished anime.
 */
export async function checkEpisodeAired(
  searchTitle: string,
  targetEpisode: number
): Promise<EpisodeAiringCheck> {
  const trimmed = searchTitle.trim();
  if (!trimmed || targetEpisode <= 0) {
    return { isAired: true, maxAiredEpisode: null };
  }

  const netState = await NetInfo.fetch();
  if (!netState.isConnected) {
    return {
      isAired: false,
      maxAiredEpisode: null,
      reason:
        "No internet connection. Please connect to the internet to verify the episode release schedule before logging.",
    };
  }

  try {
    const fetchSchedule = async (q: string) => {
      const response = await fetch("https://graphql.anilist.co", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          query: `
            query ($search: String) {
              Page(page: 1, perPage: 8) {
                media(search: $search, type: ANIME, sort: SEARCH_MATCH) {
                  id
                  title {
                    english
                    romaji
                  }
                  synonyms
                  status
                  episodes
                  nextAiringEpisode {
                    episode
                    airingAt
                  }
                }
              }
            }
          `,
          variables: { search: q },
        }),
      });

      if (!response.ok) return null;
      const json = await response.json();
      return (json?.data?.Page?.media as any[]) || [];
    };

    const asciiQuery = cleanSearchQuery(trimmed);
    let mediaList = await fetchSchedule(asciiQuery);

    if ((!mediaList || mediaList.length === 0) && /['\u2018\u2019`´]/.test(trimmed)) {
      const curlyQuery = cleanSearchQuery(trimmed).replace(/'/g, "’");
      const fallbackList = await fetchSchedule(curlyQuery);
      if (fallbackList && fallbackList.length > 0) {
        mediaList = fallbackList;
      }
    }

    if (!mediaList || mediaList.length === 0) {
      return { isAired: true, maxAiredEpisode: null };
    }

    const media = findCanonicalMedia(mediaList, trimmed);

    const nowSeconds = Math.floor(Date.now() / 1000);

    // 1. If currently releasing with a scheduled next episode
    if (media.status === "RELEASING" && media.nextAiringEpisode) {
      const nextEp = media.nextAiringEpisode.episode;
      const airingAt = media.nextAiringEpisode.airingAt;

      // If next airing time is in the future, latest released is (nextEp - 1)
      const maxAired = airingAt > nowSeconds ? nextEp - 1 : nextEp;
      if (targetEpisode > maxAired) {
        return {
          isAired: false,
          maxAiredEpisode: maxAired,
          reason: `Episode ${targetEpisode} has not aired yet. The latest released episode is Episode ${maxAired}.`,
        };
      }
    }

    // 2. If finished or has total episodes limit
    if (media.episodes && targetEpisode > media.episodes) {
      return {
        isAired: false,
        maxAiredEpisode: media.episodes,
        reason: `Episode ${targetEpisode} exceeds total released episodes (${media.episodes}).`,
      };
    }

    // 3. If show status is NOT_YET_RELEASED
    if (media.status === "NOT_YET_RELEASED") {
      return {
        isAired: false,
        maxAiredEpisode: 0,
        reason: `This series has not started airing yet.`,
      };
    }

    return { isAired: true, maxAiredEpisode: media.episodes || null };
  } catch (err) {
    console.warn("AniList airing check error:", err);
    return {
      isAired: false,
      maxAiredEpisode: null,
      reason:
        "Unable to verify episode release schedule with AniList. Please check your internet connection.",
    };
  }
}

/**
 * Loads format types for multiple titles (e.g. for Library cards).
 * Checks local cache first (AsyncStorage), then fetches missing items from AniList.
 */
export async function getShowFormats(
  shows: { id: string; title: string }[]
): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  const missing: { id: string; title: string }[] = [];

  // 1. Check local caches first
  await Promise.all(
    shows.map(async (show) => {
      try {
        const normTitle = normalizeTitle(show.title);
        const formatKey = `${FORMAT_CACHE_PREFIX}${show.id}`;
        const cachedFormat =
          (await AsyncStorage.getItem(formatKey)) ||
          (normTitle ? await AsyncStorage.getItem(`${FORMAT_CACHE_PREFIX}${normTitle}`) : null);
        if (cachedFormat) {
          result[show.id] = cachedFormat;
          return;
        }

        const detailKey = `${CACHE_KEY_PREFIX}${normTitle || show.id}`;
        const cachedDetailRaw = await AsyncStorage.getItem(detailKey);
        if (cachedDetailRaw) {
          const entry: CacheEntry = JSON.parse(cachedDetailRaw);
          if (entry.data?.format) {
            result[show.id] = entry.data.format;
            AsyncStorage.setItem(formatKey, entry.data.format).catch(() => {});
            return;
          }
        }

        missing.push(show);
      } catch {
        missing.push(show);
      }
    })
  );

  if (missing.length === 0) return result;

  // 2. Query missing in small batches from AniList
  const BATCH_SIZE = 4;
  for (let i = 0; i < missing.length; i += BATCH_SIZE) {
    const batch = missing.slice(i, i + BATCH_SIZE);
    await Promise.all(
      batch.map(async (show) => {
        try {
          const fetchFormat = async (q: string) => {
            const response = await fetch("https://graphql.anilist.co", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Accept: "application/json",
              },
              body: JSON.stringify({
                query: `
                  query ($search: String) {
                    Page(page: 1, perPage: 6) {
                      media(search: $search, type: ANIME, sort: SEARCH_MATCH) {
                        title {
                          english
                          romaji
                        }
                        format
                      }
                    }
                  }
                `,
                variables: { search: q },
              }),
            });
            if (!response.ok) return [];
            const json = await response.json();
            return (json?.data?.Page?.media as any[]) || [];
          };

          const asciiQuery = cleanSearchQuery(show.title);
          let mediaList = await fetchFormat(asciiQuery);
          if (mediaList.length === 0 && /['\u2018\u2019`´]/.test(show.title)) {
            const curlyQuery = cleanSearchQuery(show.title).replace(/'/g, "’");
            const fallbackList = await fetchFormat(curlyQuery);
            if (fallbackList.length > 0) {
              mediaList = fallbackList;
            }
          }

          if (mediaList.length > 0) {
            const targetNorm = normalizeTitle(show.title);
            const exact = mediaList.find(
              (m: any) =>
                normalizeTitle(m.title?.english) === targetNorm ||
                normalizeTitle(m.title?.romaji) === targetNorm
            );
            const media = exact || mediaList[0];
            const rawFormat = media?.format;
            if (rawFormat) {
              const formatted = formatFormat(rawFormat);
              if (formatted) {
                result[show.id] = formatted;
                AsyncStorage.setItem(`${FORMAT_CACHE_PREFIX}${show.id}`, formatted).catch(() => {});
                const norm = normalizeTitle(show.title);
                if (norm) {
                  AsyncStorage.setItem(`${FORMAT_CACHE_PREFIX}${norm}`, formatted).catch(() => {});
                }
              }
            }
          }
        } catch {
          // Gracefully continue
        }
      })
    );
  }

  return result;
}

const VALID_WEEKLY_STATUSES: ReadonlySet<string> = new Set([
  "RELEASING",
  "FINISHED",
  "HIATUS",
  "NOT_YET_RELEASED",
  "CANCELLED",
]);

function toWeeklyStatus(rawStatus: string | null | undefined): WeeklyScheduleStatus {
  const upper = (rawStatus || "").toUpperCase();
  return VALID_WEEKLY_STATUSES.has(upper)
    ? (upper as WeeklyScheduleStatus)
    : "HIATUS";
}

export async function loadWeeklyScheduleCache(): Promise<
  Record<string, WeeklyScheduleCacheEntry>
> {
  try {
    const raw = await AsyncStorage.getItem(WEEKLY_SCHEDULE_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

interface ScheduleBatchItem {
  normKey: string;
  showName: string;
  query: string;
}

async function fetchWeeklyScheduleBatch(
  items: ScheduleBatchItem[]
): Promise<{ ok: boolean; data: Record<string, any> | null }> {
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
      `
    )
    .join("\n");

  const variables: Record<string, string> = {};
  items.forEach((item, i) => {
    variables[`q${i}`] = item.query;
  });

  try {
    const response = await fetch("https://graphql.anilist.co", {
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

    const json = await response.json();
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
  options?: { forceRefresh?: boolean }
): Promise<{
  cache: Record<string, WeeklyScheduleCacheEntry>;
  isOffline: boolean;
  fetchedCount: number;
}> {
  const nowMs = Date.now();
  const nextCache = await loadWeeklyScheduleCache();
  let cacheDirty = false;
  let fetchedCount = 0;

  // 1. Deduplicate activeShows by normalized title key
  const uniqueShows = new Map<string, ActiveShowRef>();
  for (const show of shows) {
    if (!show?.show_name) continue;
    const normKey = normalizeTitle(show.show_name);
    if (!normKey || uniqueShows.has(normKey)) continue;
    uniqueShows.set(normKey, show);
  }

  // 2. Determine which shows need fetching, pre-checking 5-week Title Details cache
  const toFetch: ScheduleBatchItem[] = [];
  for (const [normKey, show] of uniqueShows.entries()) {
    const existing = nextCache[normKey];
    if (!needsScheduleFetch(existing, nowMs, Boolean(options?.forceRefresh))) {
      continue;
    }

    if (!existing) {
      try {
        const detailRaw = await AsyncStorage.getItem(`${CACHE_KEY_PREFIX}${normKey}`);
        if (detailRaw) {
          const detailEntry: CacheEntry = JSON.parse(detailRaw);
          if (detailEntry?.data?.status === "Finished Airing") {
            nextCache[normKey] = {
              anilistId: detailEntry.data.id ?? null,
              status: "FINISHED",
              totalEpisodes: detailEntry.data.episodes ?? null,
              nextEpisode: null,
              nextAiringAt: null,
              lastAiringAt: null,
              wasAiring: false,
              checkedAt: nowMs,
            };
            cacheDirty = true;
            continue;
          }
        }
      } catch {
        // Ignore malformed detail cache and fall through to AniList query
      }
    }

    toFetch.push({
      normKey,
      showName: show.show_name,
      query: cleanSearchQuery(show.show_name),
    });
  }

  if (toFetch.length === 0) {
    if (cacheDirty) {
      await AsyncStorage.setItem(
        WEEKLY_SCHEDULE_CACHE_KEY,
        JSON.stringify(nextCache)
      ).catch(() => {});
    }
    return { cache: nextCache, isOffline: false, fetchedCount: 0 };
  }

  // 3. Offline guard before dispatching network batches
  const netState = await NetInfo.fetch();
  if (!netState.isConnected) {
    if (cacheDirty) {
      await AsyncStorage.setItem(
        WEEKLY_SCHEDULE_CACHE_KEY,
        JSON.stringify(nextCache)
      ).catch(() => {});
    }
    return { cache: nextCache, isOffline: true, fetchedCount: 0 };
  }

  // 4. Batched GraphQL alias queries (6 shows per POST)
  const BATCH_SIZE = 6;
  for (let i = 0; i < toFetch.length; i += BATCH_SIZE) {
    const batch = toFetch.slice(i, i + BATCH_SIZE);
    const res = await fetchWeeklyScheduleBatch(batch);

    // Rate limit / 5xx / network error: bail cleanly without poisoning cache
    if (!res.ok || !res.data) {
      break;
    }

    const mediaByKey = new Map<string, any[]>();
    const curlyRetryItems: ScheduleBatchItem[] = [];

    batch.forEach((item, idx) => {
      const mediaList = (res.data?.[`s${idx}`]?.media as any[]) || [];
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
          const fallbackList = (retryRes.data?.[`s${idx}`]?.media as any[]) || [];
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
    await AsyncStorage.setItem(
      WEEKLY_SCHEDULE_CACHE_KEY,
      JSON.stringify(nextCache)
    ).catch(() => {});
  }

  return { cache: nextCache, isOffline: false, fetchedCount };
}
