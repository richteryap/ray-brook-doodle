import test from "node:test";
import assert from "node:assert/strict";
import {
  buildWeeklyReleaseGroups,
  buildWidgetSnapshots,
  deriveWatchlistSchedule,
  EMPTY_CALENDAR_SNAPSHOT,
  EMPTY_COMPACT_SNAPSHOT,
  formatReleaseTime,
  getLocalDayKey,
  needsScheduleFetch,
} from "../src/lib/weeklySchedule.ts";

const normalizeKey = (s) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[\u2018\u2019`´']/g, "'")
    .replace(/\s+/g, " ")
    .trim();

function localEpochSec(year, month1Based, day, hour, minute = 0) {
  return Math.floor(new Date(year, month1Based - 1, day, hour, minute, 0).getTime() / 1000);
}

test("1. Day-of-week cycling from Today across week wrap-around and <24h tomorrow check", () => {
  // Friday, May 8, 2026 at 10:00 PM local time
  const nowMs = new Date(2026, 4, 8, 22, 0, 0).getTime();

  const shows = [
    { id: "1", show_name: "Friday Late Show" },
    { id: "2", show_name: "Saturday Morning Show" },
    { id: "3", show_name: "Thursday Next Week Show" },
  ];

  const cache = {
    [normalizeKey("Friday Late Show")]: {
      anilistId: 101,
      status: "RELEASING",
      totalEpisodes: 12,
      nextEpisode: 5,
      nextAiringAt: localEpochSec(2026, 5, 8, 23, 30), // Today (Fri) 11:30 PM
      lastAiringAt: localEpochSec(2026, 5, 8, 23, 30),
      wasAiring: true,
      checkedAt: nowMs,
    },
    [normalizeKey("Saturday Morning Show")]: {
      anilistId: 102,
      status: "RELEASING",
      totalEpisodes: 24,
      nextEpisode: 6,
      nextAiringAt: localEpochSec(2026, 5, 9, 9, 0), // Tomorrow (Sat) 9:00 AM (<24h from Fri 10 PM!)
      lastAiringAt: localEpochSec(2026, 5, 9, 9, 0),
      wasAiring: true,
      checkedAt: nowMs,
    },
    [normalizeKey("Thursday Next Week Show")]: {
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

  const groups = buildWeeklyReleaseGroups(shows, cache, normalizeKey, nowMs);
  assert.equal(groups.length, 3);
  assert.equal(groups[0].headerLabel, "Today · Fri");
  assert.equal(groups[0].offset, 0);
  assert.equal(groups[0].isToday, true);

  // < 24h away tomorrow morning MUST be Tomorrow (offset 1), never Today
  assert.equal(groups[1].headerLabel, "Tomorrow · Sat");
  assert.equal(groups[1].offset, 1);
  assert.equal(groups[1].items[0].episodeLabel, "Ep 6");

  // Thursday wraps around Fri -> Sat -> Sun -> Mon -> Tue -> Wed -> Thu (offset 6)
  assert.equal(groups[2].headerLabel, "Thursday");
  assert.equal(groups[2].offset, 6);
});

test("2. Empty days are omitted cleanly", () => {
  const nowMs = new Date(2026, 4, 10, 12, 0, 0).getTime(); // Sunday
  const shows = [{ id: "1", show_name: "Wednesday Show" }];
  const cache = {
    [normalizeKey("Wednesday Show")]: {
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

  const groups = buildWeeklyReleaseGroups(shows, cache, normalizeKey, nowMs);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].headerLabel, "Wednesday");
  assert.equal(groups[0].offset, 3);
});

test("3. Same-day chronological sorting by local timeMinutes (+7d aired morning before evening)", () => {
  // Thursday 2:00 PM
  const nowMs = new Date(2026, 4, 7, 14, 0, 0).getTime();
  const shows = [
    { id: "1", show_name: "Evening Show" },
    { id: "2", show_name: "Morning Show" },
    { id: "3", show_name: "Alpha Evening Show" },
  ];

  const cache = {
    [normalizeKey("Evening Show")]: {
      anilistId: 301,
      status: "RELEASING",
      totalEpisodes: 12,
      nextEpisode: 8,
      nextAiringAt: localEpochSec(2026, 5, 7, 21, 0), // Today 9:00 PM
      lastAiringAt: localEpochSec(2026, 5, 7, 21, 0),
      wasAiring: true,
      checkedAt: nowMs,
    },
    [normalizeKey("Morning Show")]: {
      anilistId: 302,
      status: "RELEASING",
      totalEpisodes: 12,
      nextEpisode: 11,
      // AniList already rolled nextAiringEpisode to next Thu +7d at 10:00 AM
      nextAiringAt: localEpochSec(2026, 5, 14, 10, 0),
      lastAiringAt: localEpochSec(2026, 5, 14, 10, 0),
      wasAiring: true,
      checkedAt: nowMs,
    },
    [normalizeKey("Alpha Evening Show")]: {
      anilistId: 303,
      status: "RELEASING",
      totalEpisodes: 12,
      nextEpisode: 4,
      nextAiringAt: localEpochSec(2026, 5, 7, 21, 0), // Tie at 9:00 PM
      lastAiringAt: localEpochSec(2026, 5, 7, 21, 0),
      wasAiring: true,
      checkedAt: nowMs,
    },
  };

  const groups = buildWeeklyReleaseGroups(shows, cache, normalizeKey, nowMs);
  assert.equal(groups.length, 1);
  assert.deepEqual(
    groups[0].items.map((i) => i.showName),
    ["Morning Show", "Alpha Evening Show", "Evening Show"],
  );
  assert.equal(groups[0].items[0].timeLabel, "10:00 AM");
  assert.equal(groups[0].items[1].timeLabel, "9:00 PM");
});

test("4. Same-day post-airtime 'Ep N-1 · Aired' vs hiatus 'Ep N · Mon DD' distinction", () => {
  // Thursday 2:00 PM
  const nowMs = new Date(2026, 4, 7, 14, 0, 0).getTime();
  const shows = [
    { id: "1", show_name: "Aired Earlier Today" },
    { id: "2", show_name: "Skipped Week Hiatus" },
  ];

  const cache = {
    [normalizeKey("Aired Earlier Today")]: {
      anilistId: 401,
      status: "RELEASING",
      totalEpisodes: 12,
      nextEpisode: 11,
      nextAiringAt: localEpochSec(2026, 5, 14, 10, 0), // Next Thu 10:00 AM (<= 2:00 PM)
      lastAiringAt: localEpochSec(2026, 5, 14, 10, 0),
      wasAiring: true,
      checkedAt: nowMs,
    },
    [normalizeKey("Skipped Week Hiatus")]: {
      anilistId: 402,
      status: "RELEASING",
      totalEpisodes: 12,
      nextEpisode: 11,
      nextAiringAt: localEpochSec(2026, 5, 14, 22, 0), // Next Thu 10:00 PM (> 2:00 PM)
      lastAiringAt: localEpochSec(2026, 5, 14, 22, 0),
      wasAiring: true,
      checkedAt: nowMs,
    },
  };

  const groups = buildWeeklyReleaseGroups(shows, cache, normalizeKey, nowMs);
  assert.equal(groups.length, 1);
  const byName = Object.fromEntries(groups[0].items.map((i) => [i.showName, i]));

  assert.equal(byName["Aired Earlier Today"].episodeLabel, "Ep 10 · Aired");
  assert.equal(byName["Aired Earlier Today"].isAiredToday, true);

  assert.equal(byName["Skipped Week Hiatus"].episodeLabel, "Ep 11 · May 14");
  assert.equal(byName["Skipped Week Hiatus"].isAiredToday, false);
});

test("5. Offline +7d rollover projection + totalEpisodes cap prevents Ep 13 on 12-ep show", () => {
  // Currently Friday May 15, 2026 3:00 PM (offline for > 1 week)
  const nowMs = new Date(2026, 4, 15, 15, 0, 0).getTime();
  const shows = [
    { id: "1", show_name: "Ongoing Offline Show" },
    { id: "2", show_name: "Final Episode Passed Offline", total_episodes: 12 },
  ];

  const cache = {
    [normalizeKey("Ongoing Offline Show")]: {
      anilistId: 501,
      status: "RELEASING",
      totalEpisodes: 24,
      nextEpisode: 5,
      // Was Thu May 7 8:00 PM -> +1 week = Thu May 14 8:00 PM (already passed), +2 weeks = Thu May 21 8:00 PM
      nextAiringAt: localEpochSec(2026, 5, 7, 20, 0),
      lastAiringAt: localEpochSec(2026, 5, 7, 20, 0),
      wasAiring: true,
      checkedAt: localEpochSec(2026, 5, 1, 12, 0) * 1000,
    },
    [normalizeKey("Final Episode Passed Offline")]: {
      anilistId: 502,
      status: "RELEASING",
      totalEpisodes: 12,
      nextEpisode: 12,
      // Final Ep 12 aired Fri May 15 at 10:00 AM -> projected Ep 13 > 12 => Season Ended!
      nextAiringAt: localEpochSec(2026, 5, 15, 10, 0),
      lastAiringAt: localEpochSec(2026, 5, 15, 10, 0),
      wasAiring: true,
      checkedAt: localEpochSec(2026, 5, 10, 12, 0) * 1000,
    },
  };

  const groups = buildWeeklyReleaseGroups(shows, cache, normalizeKey, nowMs);
  const allItems = groups.flatMap((g) => g.items);
  const ongoing = allItems.find((i) => i.showName === "Ongoing Offline Show");
  const capped = allItems.find((i) => i.showName === "Final Episode Passed Offline");

  assert.ok(ongoing);
  assert.equal(ongoing.episodeLabel, "Ep 7");
  assert.equal(ongoing.isEstimatedOffline, true);

  assert.ok(capped);
  assert.equal(capped.episodeLabel, "Season Ended");
  assert.equal(capped.isSeasonEnded, true);
});

test("6. wasAiring: true + FINISHED retains Season Ended; wasAiring: false + FINISHED is excluded", () => {
  const nowMs = new Date(2026, 4, 8, 12, 0, 0).getTime();
  const shows = [
    { id: "1", show_name: "Just Finished Seasonal" },
    { id: "2", show_name: "Old 2018 Binge Show" },
    { id: "3", show_name: "On Hiatus Show" },
  ];

  const cache = {
    [normalizeKey("Just Finished Seasonal")]: {
      anilistId: 601,
      status: "FINISHED",
      totalEpisodes: 12,
      nextEpisode: null,
      nextAiringAt: null,
      lastAiringAt: localEpochSec(2026, 5, 1, 22, 30),
      wasAiring: true,
      checkedAt: nowMs,
    },
    [normalizeKey("Old 2018 Binge Show")]: {
      anilistId: 602,
      status: "FINISHED",
      totalEpisodes: 24,
      nextEpisode: null,
      nextAiringAt: null,
      lastAiringAt: null,
      wasAiring: false,
      checkedAt: nowMs,
    },
    [normalizeKey("On Hiatus Show")]: {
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

  const groups = buildWeeklyReleaseGroups(shows, cache, normalizeKey, nowMs);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].items.length, 1);
  assert.equal(groups[0].items[0].showName, "Just Finished Seasonal");
  assert.equal(groups[0].items[0].episodeLabel, "Season Ended");
  assert.equal(groups[0].items[0].isSeasonEnded, true);
});

test("7. needsScheduleFetch staleness boundaries and permanent FINISHED caching", () => {
  const airingAtSec = 1_780_000_000;
  const releasingEntry = {
    anilistId: 701,
    status: "RELEASING",
    totalEpisodes: 12,
    nextEpisode: 4,
    nextAiringAt: airingAtSec,
    lastAiringAt: airingAtSec,
    wasAiring: true,
    checkedAt: (airingAtSec - 3600) * 1000,
  };

  // Uncached always fetches
  assert.equal(needsScheduleFetch(undefined, airingAtSec * 1000), true);

  // Before airingAt + 300s buffer -> 0 calls
  assert.equal(needsScheduleFetch(releasingEntry, (airingAtSec + 299) * 1000), false);
  // At airingAt + 300s -> refresh
  assert.equal(needsScheduleFetch(releasingEntry, (airingAtSec + 300) * 1000), true);
  // Manual pull-to-refresh forces refresh for RELEASING
  assert.equal(needsScheduleFetch(releasingEntry, (airingAtSec - 100) * 1000, true), true);

  // FINISHED / CANCELLED never re-queries even on forceRefresh
  const finishedEntry = {
    ...releasingEntry,
    status: "FINISHED",
    nextEpisode: null,
    nextAiringAt: null,
  };
  assert.equal(needsScheduleFetch(finishedEntry, (airingAtSec + 9999999) * 1000, false), false);
  assert.equal(needsScheduleFetch(finishedEntry, (airingAtSec + 9999999) * 1000, true), false);

  const cancelledEntry = { ...finishedEntry, status: "CANCELLED" };
  assert.equal(needsScheduleFetch(cancelledEntry, (airingAtSec + 9999999) * 1000, true), false);

  // HIATUS / NOT_FOUND wait 7 days unless forced
  const hiatusEntry = {
    ...finishedEntry,
    status: "HIATUS",
    checkedAt: airingAtSec * 1000,
  };
  assert.equal(needsScheduleFetch(hiatusEntry, airingAtSec * 1000 + 6 * 86400 * 1000), false);
  assert.equal(needsScheduleFetch(hiatusEntry, airingAtSec * 1000 + 7 * 86400 * 1000), true);
  assert.equal(needsScheduleFetch(hiatusEntry, airingAtSec * 1000 + 1000, true), true);
});

test("8. Zero Display Renaming and helper formatting sanity checks", () => {
  const nowMs = new Date(2026, 4, 8, 9, 5, 0).getTime();
  const verbatimTitle = "Kaguya-sama: Love Is War’s — Fiancé 2nd Season";
  const shows = [{ id: "raw-id-1", show_name: verbatimTitle }];
  const cache = {
    [normalizeKey(verbatimTitle)]: {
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

  const groups = buildWeeklyReleaseGroups(shows, cache, normalizeKey, nowMs);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].items[0].showName, verbatimTitle);
  assert.equal(groups[0].items[0].timeLabel, "9:05 PM");
  assert.equal(formatReleaseTime(new Date(2026, 4, 8, 0, 5, 0)), "12:05 AM");
  assert.equal(formatReleaseTime(new Date(2026, 4, 8, 12, 0, 0)), "12:00 PM");
  assert.equal(getLocalDayKey(nowMs), "2026-05-08");
});

test("9. deriveWatchlistSchedule separates scheduled airing shows from unscheduledShows sorted by updated_at desc", () => {
  const nowMs = new Date(2026, 4, 9, 12, 0, 0).getTime(); // Saturday
  const shows = [
    { id: "1", show_name: "Airing Today", updated_at: "2026-05-01T10:00:00Z" },
    { id: "2", show_name: "Old Binge", updated_at: "2026-05-02T10:00:00Z" },
    { id: "3", show_name: "Uncached Offline", updated_at: "2026-05-09T09:00:00Z" },
    { id: "4", show_name: "Hiatus Show", updated_at: "2026-05-05T12:00:00Z" },
    { id: "5", show_name: "No Timestamp A" },
    { id: "6", show_name: "No Timestamp B" },
  ];

  const cache = {
    [normalizeKey("Airing Today")]: {
      anilistId: 901,
      status: "RELEASING",
      totalEpisodes: 12,
      nextEpisode: 4,
      nextAiringAt: localEpochSec(2026, 5, 9, 21, 0),
      lastAiringAt: localEpochSec(2026, 5, 9, 21, 0),
      wasAiring: true,
      checkedAt: nowMs,
    },
    [normalizeKey("Old Binge")]: {
      anilistId: 902,
      status: "FINISHED",
      totalEpisodes: 24,
      nextEpisode: null,
      nextAiringAt: null,
      lastAiringAt: null,
      wasAiring: false,
      checkedAt: nowMs,
    },
    [normalizeKey("Hiatus Show")]: {
      anilistId: 903,
      status: "HIATUS",
      totalEpisodes: null,
      nextEpisode: null,
      nextAiringAt: null,
      lastAiringAt: null,
      wasAiring: false,
      checkedAt: nowMs,
    },
  };

  const { dayGroups, unscheduledShows } = deriveWatchlistSchedule(
    shows,
    cache,
    normalizeKey,
    nowMs,
  );
  assert.equal(dayGroups.length, 1);
  assert.deepEqual(
    dayGroups[0].items.map((i) => i.showName),
    ["Airing Today"],
  );
  assert.deepEqual(
    unscheduledShows.map((s) => s.show_name),
    ["Uncached Offline", "Hiatus Show", "Old Binge", "No Timestamp A", "No Timestamp B"],
  );
});

test("10. 4-day cutoff (offset 0..3) omits Days 5-7 without leaking into Other Active", () => {
  // Saturday, May 9, 2026 at 12:00 PM
  const nowMs = new Date(2026, 4, 9, 12, 0, 0).getTime();
  const makeEntry = (id, dayOffset, hour = 20) => ({
    anilistId: id,
    status: "RELEASING",
    totalEpisodes: 12,
    nextEpisode: 3,
    nextAiringAt: localEpochSec(2026, 5, 9 + dayOffset, hour, 0),
    lastAiringAt: localEpochSec(2026, 5, 9 + dayOffset, hour, 0),
    wasAiring: true,
    checkedAt: nowMs,
  });

  const shows = [
    { id: "d0", show_name: "Day 1 Today" },
    { id: "d1", show_name: "Day 2 Tomorrow" },
    { id: "d2", show_name: "Day 3 Monday" },
    { id: "d3", show_name: "Day 4 Tuesday" },
    { id: "d4", show_name: "Day 5 Wednesday" },
    { id: "d5", show_name: "Day 6 Thursday" },
    { id: "d6", show_name: "Day 7 Friday" },
  ];

  const cache = {
    [normalizeKey("Day 1 Today")]: makeEntry(1001, 0),
    [normalizeKey("Day 2 Tomorrow")]: makeEntry(1002, 1),
    [normalizeKey("Day 3 Monday")]: makeEntry(1003, 2),
    [normalizeKey("Day 4 Tuesday")]: makeEntry(1004, 3),
    [normalizeKey("Day 5 Wednesday")]: makeEntry(1005, 4),
    [normalizeKey("Day 6 Thursday")]: makeEntry(1006, 5),
    [normalizeKey("Day 7 Friday")]: makeEntry(1007, 6),
  };

  const { compact, calendar } = buildWidgetSnapshots(shows, cache, normalizeKey, nowMs);
  assert.deepEqual(
    calendar.sections.map((s) => s.key),
    ["day-0", "day-1", "day-2", "day-3"],
  );
  assert.equal(calendar.subtitleLabel, "4-Day & Active · 4 series");

  const allWidgetTitles = [
    ...calendar.sections.flatMap((s) => s.rows.map((r) => r.title)),
    ...compact.rows.map((r) => r.title),
  ];
  for (const excluded of ["Day 5 Wednesday", "Day 6 Thursday", "Day 7 Friday"]) {
    assert.equal(allWidgetTitles.includes(excluded), false, `${excluded} must not appear`);
  }
  assert.equal(calendar.sections.some((s) => s.key === "other-active"), false);
});

test("11. Season Ended routes to Other Active in widgets while Dashboard keeps it on weekday", () => {
  // Saturday, May 9, 2026 at 12:00 PM
  const nowMs = new Date(2026, 4, 9, 12, 0, 0).getTime();
  const shows = [
    {
      id: "se-today",
      show_name: "Ended Today Slot",
      latest_episode: 12,
      total_episodes: "12",
      updated_at: "2026-05-09T11:00:00Z",
    },
    {
      id: "se-day6",
      show_name: "Ended Day 6 Slot",
      latest_episode: 24,
      updated_at: "2026-05-08T11:00:00Z",
    },
    {
      id: "binge-ep-only",
      show_name: "Unknown Total Binge",
      latest_episode: 5,
      updated_at: "2026-05-07T11:00:00Z",
    },
    {
      id: "binge-zero",
      show_name: "Brand New Binge",
      latest_episode: 0,
      updated_at: "2026-05-06T11:00:00Z",
    },
  ];

  const cache = {
    [normalizeKey("Ended Today Slot")]: {
      anilistId: 1101,
      status: "FINISHED",
      totalEpisodes: 12,
      nextEpisode: null,
      nextAiringAt: null,
      lastAiringAt: localEpochSec(2026, 5, 2, 22, 0), // Saturday (Today slot)
      wasAiring: true,
      checkedAt: nowMs,
    },
    [normalizeKey("Ended Day 6 Slot")]: {
      anilistId: 1102,
      status: "FINISHED",
      totalEpisodes: 24,
      nextEpisode: null,
      nextAiringAt: null,
      lastAiringAt: localEpochSec(2026, 5, 1, 22, 0), // Friday (Day 6 slot)
      wasAiring: true,
      checkedAt: nowMs,
    },
    [normalizeKey("Unknown Total Binge")]: {
      anilistId: 1103,
      status: "HIATUS",
      totalEpisodes: null,
      nextEpisode: null,
      nextAiringAt: null,
      lastAiringAt: null,
      wasAiring: false,
      checkedAt: nowMs,
    },
    [normalizeKey("Brand New Binge")]: {
      anilistId: 1104,
      status: "HIATUS",
      totalEpisodes: null,
      nextEpisode: null,
      nextAiringAt: null,
      lastAiringAt: null,
      wasAiring: false,
      checkedAt: nowMs,
    },
  };

  // Dashboard weekly groups still retain Season Ended on weekdays
  const dashboardGroups = buildWeeklyReleaseGroups(shows, cache, normalizeKey, nowMs);
  assert.equal(dashboardGroups.length, 2);
  assert.equal(dashboardGroups[0].items[0].showName, "Ended Today Slot");
  assert.equal(dashboardGroups[0].items[0].episodeLabel, "Season Ended");
  assert.equal(dashboardGroups[1].items[0].showName, "Ended Day 6 Slot");
  assert.equal(dashboardGroups[1].items[0].episodeLabel, "Season Ended");

  // Widgets route both Season Ended shows into Other Active with progress subtitles
  const { calendar } = buildWidgetSnapshots(shows, cache, normalizeKey, nowMs);
  assert.equal(calendar.sections.length, 1);
  assert.equal(calendar.sections[0].key, "other-active");
  assert.deepEqual(
    calendar.sections[0].rows.map((r) => ({ title: r.title, subtitle: r.subtitle, tone: r.tone })),
    [
      { title: "Ended Today Slot", subtitle: "Ep 12 / 12", tone: "muted" },
      { title: "Ended Day 6 Slot", subtitle: "Ep 24 / 24", tone: "muted" },
      { title: "Unknown Total Binge", subtitle: "Ep 5", tone: "muted" },
      { title: "Brand New Binge", subtitle: "Watching", tone: "muted" },
    ],
  );
});

test("12. 4×4 section ordering (Today -> Other Active -> Tomorrow..Day 4) and promotion when Today is empty", () => {
  const nowMs = new Date(2026, 4, 9, 12, 0, 0).getTime(); // Saturday
  const baseShows = [
    { id: "binge", show_name: "Binge Show", latest_episode: 8, total_episodes: 24 },
    { id: "sun", show_name: "Sunday Drop" },
    { id: "tue", show_name: "Tuesday Drop" },
  ];
  const baseCache = {
    [normalizeKey("Binge Show")]: {
      anilistId: 1201,
      status: "FINISHED",
      totalEpisodes: 24,
      nextEpisode: null,
      nextAiringAt: null,
      lastAiringAt: null,
      wasAiring: false,
      checkedAt: nowMs,
    },
    [normalizeKey("Sunday Drop")]: {
      anilistId: 1202,
      status: "RELEASING",
      totalEpisodes: 12,
      nextEpisode: 5,
      nextAiringAt: localEpochSec(2026, 5, 10, 9, 0),
      lastAiringAt: localEpochSec(2026, 5, 10, 9, 0),
      wasAiring: true,
      checkedAt: nowMs,
    },
    [normalizeKey("Tuesday Drop")]: {
      anilistId: 1203,
      status: "RELEASING",
      totalEpisodes: 12,
      nextEpisode: 6,
      nextAiringAt: localEpochSec(2026, 5, 12, 22, 0),
      lastAiringAt: localEpochSec(2026, 5, 12, 22, 0),
      wasAiring: true,
      checkedAt: nowMs,
    },
  };

  // With Today drop -> Today, Other Active, Tomorrow, Tuesday
  const withToday = buildWidgetSnapshots(
    [{ id: "sat", show_name: "Saturday Drop" }, ...baseShows],
    {
      ...baseCache,
      [normalizeKey("Saturday Drop")]: {
        anilistId: 1204,
        status: "RELEASING",
        totalEpisodes: 12,
        nextEpisode: 7,
        nextAiringAt: localEpochSec(2026, 5, 9, 21, 0),
        lastAiringAt: localEpochSec(2026, 5, 9, 21, 0),
        wasAiring: true,
        checkedAt: nowMs,
      },
    },
    normalizeKey,
    nowMs,
  );
  assert.deepEqual(
    withToday.calendar.sections.map((s) => s.key),
    ["day-0", "other-active", "day-1", "day-3"],
  );
  assert.equal(withToday.calendar.sections[0].isToday, true);
  assert.equal(withToday.calendar.sections[1].title, "Other Active");

  // Without Today drop -> Other Active promoted to index 0
  const withoutToday = buildWidgetSnapshots(baseShows, baseCache, normalizeKey, nowMs);
  assert.deepEqual(
    withoutToday.calendar.sections.map((s) => s.key),
    ["other-active", "day-1", "day-3"],
  );
  assert.equal(withoutToday.compact.headerTitle, "Watching");
  assert.equal(withoutToday.compact.badgeLabel, "1 Active");
});

test("13. 2×2 smart backfill, 4×4 15-row Other Active cap, and empty watchlist fallback", () => {
  const nowMs = new Date(2026, 4, 9, 12, 0, 0).getTime(); // Saturday

  // Empty fallback
  const empty = buildWidgetSnapshots([], {}, normalizeKey, nowMs);
  assert.deepEqual(empty.compact, EMPTY_COMPACT_SNAPSHOT);
  assert.deepEqual(empty.calendar, EMPTY_CALENDAR_SNAPSHOT);

  // Backfill: 1 Today + 1 Other Active + 2 Upcoming => 3 rows, moreCount = 1
  const backfillShows = [
    { id: "t1", show_name: "Today One" },
    { id: "o1", show_name: "Active Binge", latest_episode: 3, total_episodes: 12 },
    { id: "u1", show_name: "Sunday One" },
    { id: "u2", show_name: "Monday One" },
  ];
  const backfillCache = {
    [normalizeKey("Today One")]: {
      anilistId: 1301,
      status: "RELEASING",
      totalEpisodes: 12,
      nextEpisode: 2,
      nextAiringAt: localEpochSec(2026, 5, 9, 20, 0),
      lastAiringAt: localEpochSec(2026, 5, 9, 20, 0),
      wasAiring: true,
      checkedAt: nowMs,
    },
    [normalizeKey("Sunday One")]: {
      anilistId: 1302,
      status: "RELEASING",
      totalEpisodes: 12,
      nextEpisode: 4,
      nextAiringAt: localEpochSec(2026, 5, 10, 9, 0),
      lastAiringAt: localEpochSec(2026, 5, 10, 9, 0),
      wasAiring: true,
      checkedAt: nowMs,
    },
    [normalizeKey("Monday One")]: {
      anilistId: 1303,
      status: "RELEASING",
      totalEpisodes: 12,
      nextEpisode: 5,
      nextAiringAt: localEpochSec(2026, 5, 11, 21, 0),
      lastAiringAt: localEpochSec(2026, 5, 11, 21, 0),
      wasAiring: true,
      checkedAt: nowMs,
    },
  };
  const backfilled = buildWidgetSnapshots(backfillShows, backfillCache, normalizeKey, nowMs);
  assert.equal(backfilled.compact.headerTitle, "Today · Sat");
  assert.equal(backfilled.compact.badgeLabel, "1 Today");
  assert.equal(backfilled.compact.rows.length, 3);
  assert.equal(backfilled.compact.moreCount, 1);
  assert.deepEqual(
    backfilled.compact.rows.map((r) => ({ title: r.title, subtitle: r.subtitle })),
    [
      { title: "Today One", subtitle: "Ep 2 · 8:00 PM" },
      { title: "Active Binge", subtitle: "Ep 3 / 12" },
      { title: "Sunday One", subtitle: "Sun · Ep 4 · 9:00 AM" },
    ],
  );

  // Up Next header when only upcoming 4-day releases exist
  const upcomingOnly = buildWidgetSnapshots(
    [{ id: "u1", show_name: "Sunday One" }],
    backfillCache,
    normalizeKey,
    nowMs,
  );
  assert.equal(upcomingOnly.compact.headerTitle, "Up Next");
  assert.equal(upcomingOnly.compact.badgeLabel, "1 Soon");

  // 4×4 15-row cap on Other Active
  const manyShows = Array.from({ length: 18 }, (_, i) => ({
    id: `m-${i}`,
    show_name: `Binge Series ${i + 1}`,
    latest_episode: i + 1,
    total_episodes: 24,
    updated_at: new Date(nowMs - (18 - i) * 60_000).toISOString(),
  }));
  const capped = buildWidgetSnapshots(manyShows, {}, normalizeKey, nowMs);
  assert.equal(capped.calendar.sections[0].key, "other-active");
  assert.equal(capped.calendar.sections[0].countLabel, "18");
  assert.equal(capped.calendar.sections[0].rows.length, 15);
  assert.equal(capped.calendar.sections[0].moreCount, 3);
  assert.equal(capped.calendar.sections[0].rows[0].title, "Binge Series 18");
});

test("14. Zero Display Renaming across scheduled and Other Active widget rows", () => {
  const nowMs = new Date(2026, 4, 8, 9, 5, 0).getTime(); // Friday
  const scheduledVerbatim = "Kaguya-sama: Love Is War’s — Fiancé 2nd Season";
  const otherVerbatim = "Steins;Gate 0 — Déjà Vu’s S2";
  const shows = [
    { id: "sched-1", show_name: scheduledVerbatim },
    { id: "other-1", show_name: otherVerbatim, latest_episode: 7, total_episodes: 23 },
  ];
  const cache = {
    [normalizeKey(scheduledVerbatim)]: {
      anilistId: 1401,
      status: "RELEASING",
      totalEpisodes: 12,
      nextEpisode: 2,
      nextAiringAt: localEpochSec(2026, 5, 8, 21, 5),
      lastAiringAt: localEpochSec(2026, 5, 8, 21, 5),
      wasAiring: true,
      checkedAt: nowMs,
    },
  };

  const { compact, calendar } = buildWidgetSnapshots(shows, cache, normalizeKey, nowMs);
  assert.equal(compact.rows[0].title, scheduledVerbatim);
  assert.equal(compact.rows[1].title, otherVerbatim);
  assert.equal(calendar.sections[0].rows[0].title, scheduledVerbatim);
  assert.equal(calendar.sections[1].rows[0].title, otherVerbatim);
});
