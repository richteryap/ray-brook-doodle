import test from "node:test";
import assert from "node:assert/strict";
import {
  buildWeeklyReleaseGroups,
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
