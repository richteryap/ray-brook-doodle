import { describe, expect, it } from "vitest";
import { normalizeTitle } from "./mediaParser";
import {
  buildWeeklyReleaseGroups,
  deriveWatchlistSchedule,
  formatReleaseTime,
  getLocalDayKey,
  needsScheduleFetch,
  type WeeklyScheduleCacheEntry,
} from "./weeklySchedule";

function localEpochSec(
  year: number,
  month1Based: number,
  day: number,
  hour: number,
  minute = 0,
): number {
  return Math.floor(
    new Date(year, month1Based - 1, day, hour, minute, 0).getTime() / 1000,
  );
}

describe("weeklySchedule", () => {
  it("1. handles day-of-week cycling from Today across wrap-around and <24h tomorrow check", () => {
    // Friday, May 8, 2026 at 10:00 PM local time
    const nowMs = new Date(2026, 4, 8, 22, 0, 0).getTime();

    const shows = [
      { id: "1", show_name: "Friday Late Show" },
      { id: "2", show_name: "Saturday Morning Show" },
      { id: "3", show_name: "Thursday Next Week Show" },
    ];

    const cache: Record<string, WeeklyScheduleCacheEntry> = {
      [normalizeTitle("Friday Late Show")]: {
        anilistId: 101,
        status: "RELEASING",
        totalEpisodes: 12,
        nextEpisode: 5,
        nextAiringAt: localEpochSec(2026, 5, 8, 23, 30), // Today (Fri) 11:30 PM
        lastAiringAt: localEpochSec(2026, 5, 8, 23, 30),
        wasAiring: true,
        checkedAt: nowMs,
      },
      [normalizeTitle("Saturday Morning Show")]: {
        anilistId: 102,
        status: "RELEASING",
        totalEpisodes: 24,
        nextEpisode: 6,
        nextAiringAt: localEpochSec(2026, 5, 9, 9, 0), // Tomorrow (Sat) 9:00 AM (<24h!)
        lastAiringAt: localEpochSec(2026, 5, 9, 9, 0),
        wasAiring: true,
        checkedAt: nowMs,
      },
      [normalizeTitle("Thursday Next Week Show")]: {
        anilistId: 103,
        status: "RELEASING",
        totalEpisodes: 12,
        nextEpisode: 7,
        nextAiringAt: localEpochSec(2026, 5, 14, 20, 0), // Next Thu 8:00 PM (wrap-around)
        lastAiringAt: localEpochSec(2026, 5, 14, 20, 0),
        wasAiring: true,
        checkedAt: nowMs,
      },
    };

    const groups = buildWeeklyReleaseGroups(shows, cache, normalizeTitle, nowMs);
    expect(groups).toHaveLength(3);
    expect(groups[0].headerLabel).toBe("Today · Fri");
    expect(groups[0].offset).toBe(0);
    expect(groups[0].isToday).toBe(true);

    // < 24h away tomorrow morning MUST be Tomorrow (offset 1), never Today
    expect(groups[1].headerLabel).toBe("Tomorrow · Sat");
    expect(groups[1].offset).toBe(1);
    expect(groups[1].items[0].episodeLabel).toBe("Ep 6");

    // Thursday wraps around Fri -> Sat -> Sun -> Mon -> Tue -> Wed -> Thu (offset 6)
    expect(groups[2].headerLabel).toBe("Thursday");
    expect(groups[2].offset).toBe(6);
  });

  it("2. omits empty days cleanly", () => {
    const nowMs = new Date(2026, 4, 10, 12, 0, 0).getTime(); // Sunday
    const shows = [{ id: "1", show_name: "Wednesday Show" }];
    const cache: Record<string, WeeklyScheduleCacheEntry> = {
      [normalizeTitle("Wednesday Show")]: {
        anilistId: 201,
        status: "RELEASING",
        totalEpisodes: 12,
        nextEpisode: 3,
        nextAiringAt: localEpochSec(2026, 5, 13, 21, 0),
        lastAiringAt: localEpochSec(2026, 5, 13, 21, 0),
        wasAiring: true,
        checkedAt: nowMs,
      },
    };

    const groups = buildWeeklyReleaseGroups(shows, cache, normalizeTitle, nowMs);
    expect(groups).toHaveLength(1);
    expect(groups[0].headerLabel).toBe("Wednesday");
    expect(groups[0].offset).toBe(3);
  });

  it("3. sorts same-day items chronologically by local timeMinutes (+7d aired morning before evening)", () => {
    // Thursday 2:00 PM
    const nowMs = new Date(2026, 4, 7, 14, 0, 0).getTime();
    const shows = [
      { id: "1", show_name: "Evening Show" },
      { id: "2", show_name: "Morning Show" },
      { id: "3", show_name: "Alpha Evening Show" },
    ];

    const cache: Record<string, WeeklyScheduleCacheEntry> = {
      [normalizeTitle("Evening Show")]: {
        anilistId: 301,
        status: "RELEASING",
        totalEpisodes: 12,
        nextEpisode: 8,
        nextAiringAt: localEpochSec(2026, 5, 7, 21, 0),
        lastAiringAt: localEpochSec(2026, 5, 7, 21, 0),
        wasAiring: true,
        checkedAt: nowMs,
      },
      [normalizeTitle("Morning Show")]: {
        anilistId: 302,
        status: "RELEASING",
        totalEpisodes: 12,
        nextEpisode: 11,
        nextAiringAt: localEpochSec(2026, 5, 14, 10, 0),
        lastAiringAt: localEpochSec(2026, 5, 14, 10, 0),
        wasAiring: true,
        checkedAt: nowMs,
      },
      [normalizeTitle("Alpha Evening Show")]: {
        anilistId: 303,
        status: "RELEASING",
        totalEpisodes: 12,
        nextEpisode: 4,
        nextAiringAt: localEpochSec(2026, 5, 7, 21, 0),
        lastAiringAt: localEpochSec(2026, 5, 7, 21, 0),
        wasAiring: true,
        checkedAt: nowMs,
      },
    };

    const groups = buildWeeklyReleaseGroups(shows, cache, normalizeTitle, nowMs);
    expect(groups).toHaveLength(1);
    expect(groups[0].items.map((i) => i.showName)).toEqual([
      "Morning Show",
      "Alpha Evening Show",
      "Evening Show",
    ]);
    expect(groups[0].items[0].timeLabel).toBe("10:00 AM");
    expect(groups[0].items[1].timeLabel).toBe("9:00 PM");
  });

  it("4. distinguishes same-day post-airtime 'Ep N-1 · Aired' from hiatus 'Ep N · Mon DD'", () => {
    // Thursday 2:00 PM
    const nowMs = new Date(2026, 4, 7, 14, 0, 0).getTime();
    const shows = [
      { id: "1", show_name: "Aired Earlier Today" },
      { id: "2", show_name: "Skipped Week Hiatus" },
    ];

    const cache: Record<string, WeeklyScheduleCacheEntry> = {
      [normalizeTitle("Aired Earlier Today")]: {
        anilistId: 401,
        status: "RELEASING",
        totalEpisodes: 12,
        nextEpisode: 11,
        nextAiringAt: localEpochSec(2026, 5, 14, 10, 0),
        lastAiringAt: localEpochSec(2026, 5, 14, 10, 0),
        wasAiring: true,
        checkedAt: nowMs,
      },
      [normalizeTitle("Skipped Week Hiatus")]: {
        anilistId: 402,
        status: "RELEASING",
        totalEpisodes: 12,
        nextEpisode: 11,
        nextAiringAt: localEpochSec(2026, 5, 14, 22, 0),
        lastAiringAt: localEpochSec(2026, 5, 14, 22, 0),
        wasAiring: true,
        checkedAt: nowMs,
      },
    };

    const groups = buildWeeklyReleaseGroups(shows, cache, normalizeTitle, nowMs);
    expect(groups).toHaveLength(1);
    const byName = Object.fromEntries(groups[0].items.map((i) => [i.showName, i]));

    expect(byName["Aired Earlier Today"].episodeLabel).toBe("Ep 10 · Aired");
    expect(byName["Aired Earlier Today"].isAiredToday).toBe(true);

    expect(byName["Skipped Week Hiatus"].episodeLabel).toBe("Ep 11 · May 14");
    expect(byName["Skipped Week Hiatus"].isAiredToday).toBe(false);
  });

  it("5. handles offline +7d rollover projection and totalEpisodes cap to prevent Ep 13 on 12-ep show", () => {
    // Currently Friday May 15, 2026 3:00 PM (offline for > 1 week)
    const nowMs = new Date(2026, 4, 15, 15, 0, 0).getTime();
    const shows = [
      { id: "1", show_name: "Ongoing Offline Show" },
      { id: "2", show_name: "Final Episode Passed Offline", total_episodes: 12 },
    ];

    const cache: Record<string, WeeklyScheduleCacheEntry> = {
      [normalizeTitle("Ongoing Offline Show")]: {
        anilistId: 501,
        status: "RELEASING",
        totalEpisodes: 24,
        nextEpisode: 5,
        nextAiringAt: localEpochSec(2026, 5, 7, 20, 0),
        lastAiringAt: localEpochSec(2026, 5, 7, 20, 0),
        wasAiring: true,
        checkedAt: localEpochSec(2026, 5, 1, 12, 0) * 1000,
      },
      [normalizeTitle("Final Episode Passed Offline")]: {
        anilistId: 502,
        status: "RELEASING",
        totalEpisodes: 12,
        nextEpisode: 12,
        nextAiringAt: localEpochSec(2026, 5, 15, 10, 0),
        lastAiringAt: localEpochSec(2026, 5, 15, 10, 0),
        wasAiring: true,
        checkedAt: localEpochSec(2026, 5, 10, 12, 0) * 1000,
      },
    };

    const groups = buildWeeklyReleaseGroups(shows, cache, normalizeTitle, nowMs);
    const allItems = groups.flatMap((g) => g.items);
    const ongoing = allItems.find((i) => i.showName === "Ongoing Offline Show");
    const capped = allItems.find((i) => i.showName === "Final Episode Passed Offline");

    expect(ongoing).toBeDefined();
    expect(ongoing?.episodeLabel).toBe("Ep 7");
    expect(ongoing?.isEstimatedOffline).toBe(true);

    expect(capped).toBeDefined();
    expect(capped?.episodeLabel).toBe("—");
    expect(capped?.timeLabel).toBe("Season Ended");
    expect(capped?.isSeasonEnded).toBe(true);
  });

  it("6. retains wasAiring: true + FINISHED as Season Ended and excludes wasAiring: false + FINISHED", () => {
    const nowMs = new Date(2026, 4, 8, 12, 0, 0).getTime();
    const shows = [
      { id: "1", show_name: "Just Finished Seasonal" },
      { id: "2", show_name: "Old 2018 Binge Show" },
      { id: "3", show_name: "On Hiatus Show" },
    ];

    const cache: Record<string, WeeklyScheduleCacheEntry> = {
      [normalizeTitle("Just Finished Seasonal")]: {
        anilistId: 601,
        status: "FINISHED",
        totalEpisodes: 12,
        nextEpisode: null,
        nextAiringAt: null,
        lastAiringAt: localEpochSec(2026, 5, 1, 22, 30),
        wasAiring: true,
        checkedAt: nowMs,
      },
      [normalizeTitle("Old 2018 Binge Show")]: {
        anilistId: 602,
        status: "FINISHED",
        totalEpisodes: 24,
        nextEpisode: null,
        nextAiringAt: null,
        lastAiringAt: null,
        wasAiring: false,
        checkedAt: nowMs,
      },
      [normalizeTitle("On Hiatus Show")]: {
        anilistId: 603,
        status: "HIATUS",
        totalEpisodes: null,
        nextEpisode: null,
        nextAiringAt: null,
        lastAiringAt: null,
        wasAiring: false,
        checkedAt: nowMs,
      },
    };

    const groups = buildWeeklyReleaseGroups(shows, cache, normalizeTitle, nowMs);
    expect(groups).toHaveLength(1);
    expect(groups[0].items).toHaveLength(1);
    expect(groups[0].items[0].showName).toBe("Just Finished Seasonal");
    expect(groups[0].items[0].episodeLabel).toBe("—");
    expect(groups[0].items[0].timeLabel).toBe("Season Ended");
    expect(groups[0].items[0].isSeasonEnded).toBe(true);
  });

  it("7. respects needsScheduleFetch staleness boundaries and permanent FINISHED caching", () => {
    const airingAtSec = 1_780_000_000;
    const releasingEntry: WeeklyScheduleCacheEntry = {
      anilistId: 701,
      status: "RELEASING",
      totalEpisodes: 12,
      nextEpisode: 4,
      nextAiringAt: airingAtSec,
      lastAiringAt: airingAtSec,
      wasAiring: true,
      checkedAt: (airingAtSec - 3600) * 1000,
    };

    expect(needsScheduleFetch(undefined, airingAtSec * 1000)).toBe(true);
    expect(needsScheduleFetch(releasingEntry, (airingAtSec + 299) * 1000)).toBe(false);
    expect(needsScheduleFetch(releasingEntry, (airingAtSec + 300) * 1000)).toBe(true);
    expect(needsScheduleFetch(releasingEntry, (airingAtSec - 100) * 1000, true)).toBe(
      true,
    );

    const finishedEntry: WeeklyScheduleCacheEntry = {
      ...releasingEntry,
      status: "FINISHED",
      nextEpisode: null,
      nextAiringAt: null,
    };
    expect(
      needsScheduleFetch(finishedEntry, (airingAtSec + 9999999) * 1000, false),
    ).toBe(false);
    expect(
      needsScheduleFetch(finishedEntry, (airingAtSec + 9999999) * 1000, true),
    ).toBe(false);

    const cancelledEntry: WeeklyScheduleCacheEntry = {
      ...finishedEntry,
      status: "CANCELLED",
    };
    expect(
      needsScheduleFetch(cancelledEntry, (airingAtSec + 9999999) * 1000, true),
    ).toBe(false);

    const hiatusEntry: WeeklyScheduleCacheEntry = {
      ...finishedEntry,
      status: "HIATUS",
      checkedAt: airingAtSec * 1000,
    };
    expect(
      needsScheduleFetch(hiatusEntry, airingAtSec * 1000 + 6 * 86400 * 1000),
    ).toBe(false);
    expect(
      needsScheduleFetch(hiatusEntry, airingAtSec * 1000 + 7 * 86400 * 1000),
    ).toBe(true);
    expect(needsScheduleFetch(hiatusEntry, airingAtSec * 1000 + 1000, true)).toBe(
      true,
    );
  });

  it("8. enforces Zero Display Renaming and helper formatting", () => {
    const nowMs = new Date(2026, 4, 8, 9, 5, 0).getTime();
    const verbatimTitle = "Kaguya-sama: Love Is War’s — Fiancé 2nd Season";
    const shows = [{ id: "raw-id-1", show_name: verbatimTitle }];
    const cache: Record<string, WeeklyScheduleCacheEntry> = {
      [normalizeTitle(verbatimTitle)]: {
        anilistId: 801,
        status: "RELEASING",
        totalEpisodes: 12,
        nextEpisode: 2,
        nextAiringAt: localEpochSec(2026, 5, 8, 21, 5),
        lastAiringAt: localEpochSec(2026, 5, 8, 21, 5),
        wasAiring: true,
        checkedAt: nowMs,
      },
    };

    const groups = buildWeeklyReleaseGroups(shows, cache, normalizeTitle, nowMs);
    expect(groups).toHaveLength(1);
    expect(groups[0].items[0].showName).toBe(verbatimTitle);
    expect(groups[0].items[0].timeLabel).toBe("9:05 PM");
    expect(formatReleaseTime(new Date(2026, 4, 8, 0, 5, 0))).toBe("12:05 AM");
    expect(formatReleaseTime(new Date(2026, 4, 8, 12, 0, 0))).toBe("12:00 PM");
    expect(getLocalDayKey(nowMs)).toBe("2026-05-08");
  });

  it("9. separates unscheduledShows sorted by updated_at desc and populates scheduleByShowId", () => {
    const nowMs = new Date(2026, 4, 8, 18, 0, 0).getTime(); // Fri 6:00 PM
    const verbatimAiring = "Frieren’s Journey — 2nd Season";
    const verbatimBinge = "Hunter × Hunter (2011) — Old Binge";
    const verbatimHiatus = "Hiatus Series’ Title";

    const shows = [
      {
        id: "binge-old",
        show_name: verbatimBinge,
        latest_episode: 50,
        total_episodes: "148",
        updated_at: "2026-05-01T10:00:00.000Z",
      },
      {
        id: "airing-1",
        show_name: verbatimAiring,
        latest_episode: 4,
        total_episodes: 12,
        updated_at: "2026-05-08T12:00:00.000Z",
      },
      {
        id: "hiatus-new",
        show_name: verbatimHiatus,
        latest_episode: 6,
        total_episodes: 12,
        updated_at: "2026-05-07T10:00:00.000Z",
      },
      {
        id: "uncached-mid",
        show_name: "Uncached Show",
        latest_episode: 1,
        total_episodes: 0,
        updated_at: "2026-05-05T10:00:00.000Z",
      },
    ];

    const cache: Record<string, WeeklyScheduleCacheEntry> = {
      [normalizeTitle(verbatimAiring)]: {
        anilistId: 901,
        status: "RELEASING",
        totalEpisodes: 12,
        nextEpisode: 5,
        nextAiringAt: localEpochSec(2026, 5, 8, 22, 0),
        lastAiringAt: localEpochSec(2026, 5, 8, 22, 0),
        wasAiring: true,
        checkedAt: nowMs,
      },
      [normalizeTitle(verbatimBinge)]: {
        anilistId: 902,
        status: "FINISHED",
        totalEpisodes: 148,
        nextEpisode: null,
        nextAiringAt: null,
        lastAiringAt: null,
        wasAiring: false,
        checkedAt: nowMs,
      },
      [normalizeTitle(verbatimHiatus)]: {
        anilistId: 903,
        status: "HIATUS",
        totalEpisodes: 12,
        nextEpisode: null,
        nextAiringAt: null,
        lastAiringAt: null,
        wasAiring: false,
        checkedAt: nowMs,
      },
    };

    const result = deriveWatchlistSchedule(shows, cache, normalizeTitle, nowMs);

    expect(result.dayGroups).toHaveLength(1);
    expect(result.dayGroups[0].items[0].showName).toBe(verbatimAiring);

    expect(result.unscheduledShows.map((s) => s.show_name)).toEqual([
      verbatimHiatus,
      "Uncached Show",
      verbatimBinge,
    ]);

    expect(result.scheduleByShowId["airing-1"]).toEqual({
      nextEpisodeLabel: "Ep 5",
      releaseTimeLabel: "10:00 PM",
      dayLabel: "Today · Fri",
      isAiredToday: false,
      isSeasonEnded: false,
      isEstimatedOffline: false,
      status: "RELEASING",
    });

    expect(result.scheduleByShowId["binge-old"]).toEqual({
      nextEpisodeLabel: "—",
      releaseTimeLabel: "Season Ended",
      dayLabel: null,
      isAiredToday: false,
      isSeasonEnded: true,
      isEstimatedOffline: false,
      status: "FINISHED",
    });

    expect(result.scheduleByShowId["uncached-mid"]).toEqual({
      nextEpisodeLabel: "—",
      releaseTimeLabel: "—",
      dayLabel: null,
      isAiredToday: false,
      isSeasonEnded: false,
      isEstimatedOffline: false,
      status: null,
    });
  });

  it("10. parses string total_episodes from Supabase for offline rollover cap", () => {
    const nowMs = new Date(2026, 4, 15, 15, 0, 0).getTime();
    const shows = [
      { id: "str-cap", show_name: "String Total Cap Show", total_episodes: "12" },
    ];
    const cache: Record<string, WeeklyScheduleCacheEntry> = {
      [normalizeTitle("String Total Cap Show")]: {
        anilistId: 1001,
        status: "RELEASING",
        totalEpisodes: null,
        nextEpisode: 12,
        nextAiringAt: localEpochSec(2026, 5, 15, 10, 0),
        lastAiringAt: localEpochSec(2026, 5, 15, 10, 0),
        wasAiring: true,
        checkedAt: localEpochSec(2026, 5, 10, 12, 0) * 1000,
      },
    };

    const result = deriveWatchlistSchedule(shows, cache, normalizeTitle, nowMs);
    expect(result.scheduleByShowId["str-cap"].nextEpisodeLabel).toBe("—");
    expect(result.scheduleByShowId["str-cap"].releaseTimeLabel).toBe("Season Ended");
    expect(result.scheduleByShowId["str-cap"].isSeasonEnded).toBe(true);
  });
});
