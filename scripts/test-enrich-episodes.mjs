import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildSupabaseHeaders,
  buildUnmatchedIssueComment,
  clampBatchLimit,
  cleanSearchQuery,
  findConfidentAniListMatch,
  formatCodeCell,
  formatMediaFormat,
  getCanonicalAniListTitle,
  normalizeLooseTitle,
  normalizeTitle,
  resolveAniListMatch,
  runEnrichment,
  UNMATCHED_ISSUE_TITLE,
} from './enrich-episodes.mjs';

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('normalizeTitle & cleanSearchQuery', () => {
  it('normalizes diacritics, curly quotes, and season variants', () => {
    assert.equal(normalizeTitle('My Fiancé’s Story 2nd Season'), 'my fiance\'s story season 2');
    assert.equal(normalizeTitle('My Fiance\'s Story Season II'), 'my fiance\'s story season 2');
    assert.equal(normalizeTitle('My Fiance`s Story S2'), 'my fiance\'s story season 2');
    assert.equal(normalizeTitle('Mob Psycho 100 II'), 'mob psycho 100 ii');
    assert.equal(cleanSearchQuery('Café 2nd Season'), 'Cafe Season 2');
    assert.equal(cleanSearchQuery('Show Season IV'), 'Show Season 4');
  });

  it('clamps batch limit safely to 1..180 with default 120', () => {
    assert.equal(clampBatchLimit(undefined), 120);
    assert.equal(clampBatchLimit(''), 120);
    assert.equal(clampBatchLimit('abc'), 120);
    assert.equal(clampBatchLimit('0'), 1);
    assert.equal(clampBatchLimit('-5'), 1);
    assert.equal(clampBatchLimit('999'), 180);
    assert.equal(clampBatchLimit('24'), 24);
  });

  it('builds Supabase headers cleanly for both sb_secret_ and legacy JWT keys', () => {
    const secretHeaders = buildSupabaseHeaders('sb_secret_abc123', { Accept: 'application/json' });
    assert.deepEqual(secretHeaders, {
      apikey: 'sb_secret_abc123',
      Accept: 'application/json',
    });
    assert.equal('Authorization' in secretHeaders, false);

    const legacyHeaders = buildSupabaseHeaders('eyJhbGciOiJIUzI1NiJ9.payload.sig', {
      'Content-Type': 'application/json',
    });
    assert.deepEqual(legacyHeaders, {
      apikey: 'eyJhbGciOiJIUzI1NiJ9.payload.sig',
      Authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig',
      'Content-Type': 'application/json',
    });
  });
});

describe('findConfidentAniListMatch', () => {
  it('rejects fuzzy mediaList[0] fallback and wrong seasons', () => {
    const mediaList = [
      {
        id: 1,
        title: { english: 'JUJUTSU KAISEN', romaji: 'Jujutsu Kaisen', native: '呪術廻戦' },
        synonyms: ['JJK'],
        episodes: 24,
      },
      {
        id: 2,
        title: { english: 'JUJUTSU KAISEN Season 2', romaji: 'Jujutsu Kaisen 2nd Season', native: '呪術廻戦 第2期' },
        synonyms: [],
        episodes: 23,
      },
    ];
    assert.equal(findConfidentAniListMatch(mediaList, 'JJK S2'), null);
    assert.equal(findConfidentAniListMatch(mediaList, 'JUJUTSU KAISEN 3rd Season'), null);
  });

  it('rejects exact title match when episodes is null or 0', () => {
    const mediaList = [
      {
        id: 10,
        title: { english: 'One Piece', romaji: 'ONE PIECE', native: 'ワンピース' },
        synonyms: [],
        episodes: null,
      },
      {
        id: 11,
        title: { english: 'Zero Ep Show', romaji: 'Zero Ep Show', native: null },
        synonyms: [],
        episodes: 0,
      },
    ];
    assert.equal(findConfidentAniListMatch(mediaList, 'One Piece'), null);
    assert.equal(findConfidentAniListMatch(mediaList, 'Zero Ep Show'), null);
  });

  it('prefers official title.{english,romaji,native} match over synonym match', () => {
    const mediaList = [
      {
        id: 100,
        title: { english: 'Example OVA', romaji: 'Example OVA', native: null },
        synonyms: ['Target Title'],
        episodes: 2,
      },
      {
        id: 200,
        title: { english: 'Target Title', romaji: 'Target Title', native: null },
        synonyms: [],
        episodes: 12,
      },
    ];
    const match = findConfidentAniListMatch(mediaList, 'Target Title');
    assert.equal(match?.id, 200);
    assert.equal(match?.episodes, 12);
  });

  it('matches official synonyms when episodes > 0', () => {
    const mediaList = [
      {
        id: 300,
        title: { english: 'Some Long English Name', romaji: 'Long Romaji', native: null },
        synonyms: ['Frieren’s Journey 2nd Season'],
        episodes: 10,
      },
    ];
    const match = findConfidentAniListMatch(mediaList, "Frieren's Journey Season 2");
    assert.equal(match?.id, 300);
    assert.equal(match?.episodes, 10);
  });

  it('matches punctuation-insensitive official titles and synonyms uniquely', () => {
    assert.equal(normalizeLooseTitle('AHO-GIRL'), 'aho girl');
    assert.equal(normalizeLooseTitle('Angel Beats!'), 'angel beats');
    assert.equal(
      normalizeLooseTitle('Battle in 5 seconds after meeting.'),
      'battle in 5 seconds after meeting',
    );

    assert.equal(
      findConfidentAniListMatch(
        [{ id: 98251, title: { english: 'AHO-GIRL', romaji: 'Aho-Girl' }, synonyms: [], episodes: 12 }],
        'Aho Girl',
      )?.episodes,
      12,
    );
    assert.equal(
      findConfidentAniListMatch(
        [{ id: 6547, title: { english: 'Angel Beats!', romaji: 'Angel Beats!' }, synonyms: [], episodes: 13 }],
        'Angel Beats',
      )?.episodes,
      13,
    );
    assert.equal(
      findConfidentAniListMatch(
        [
          {
            id: 126047,
            title: { english: 'Battle Game in 5 Seconds', romaji: 'Deatte 5-byou de Battle' },
            synonyms: ['Battle in 5 seconds after meeting.'],
            episodes: 12,
          },
        ],
        'Battle in 5 Seconds after Meeting',
      )?.episodes,
      12,
    );
  });

  it('rejects ambiguous punctuation-insensitive ties and unrelated partial matches', () => {
    const ambiguous = [
      { id: 1, title: { english: 'K-ON!', romaji: 'K-ON!' }, synonyms: [], episodes: 13 },
      { id: 2, title: { english: 'K-ON!!', romaji: 'K-ON!!' }, synonyms: [], episodes: 26 },
    ];
    assert.equal(findConfidentAniListMatch(ambiguous, 'K-ON'), null);
    assert.equal(findConfidentAniListMatch(ambiguous, 'K-ON!')?.id, 1);

    const unrelated = [
      {
        id: 217391,
        title: { english: '1999! Occult Countermeasures Department', romaji: '1999!' },
        synonyms: ['1999! Arcane Incident Department'],
        episodes: 8,
      },
    ];
    assert.equal(findConfidentAniListMatch(unrelated, 'Arcane'), null);
  });

  it('defaults exact-title TV+Movie ties to TV with needsReview: true', () => {
    const goldenTime = [
      {
        id: 19951,
        title: { english: 'Golden Time', romaji: 'Golden Time', native: null },
        synonyms: [],
        episodes: 1,
        format: 'MOVIE',
        popularity: 5000,
      },
      {
        id: 17895,
        title: { english: 'Golden Time', romaji: 'Golden Time', native: null },
        synonyms: [],
        episodes: 24,
        format: 'TV',
        popularity: 180000,
      },
    ];

    const resolved = resolveAniListMatch(goldenTime, 'Golden Time');
    assert.equal(resolved.media?.id, 17895);
    assert.equal(resolved.media?.format, 'TV');
    assert.equal(resolved.needsReview, true);
    assert.equal(findConfidentAniListMatch(goldenTime, 'Golden Time'), null);
  });

  it('picks highest-popularity TV when multiple TV entries share the exact title', () => {
    const tvTie = [
      {
        id: 1,
        title: { english: 'Example Show', romaji: 'Example Show', native: null },
        synonyms: [],
        episodes: 12,
        format: 'TV',
        popularity: 12000,
      },
      {
        id: 2,
        title: { english: 'Example Show', romaji: 'Example Show', native: null },
        synonyms: [],
        episodes: 24,
        format: 'TV',
        popularity: 95000,
      },
    ];

    const resolved = resolveAniListMatch(tvTie, 'Example Show');
    assert.equal(resolved.media?.id, 2);
    assert.equal(resolved.needsReview, true);
  });

  it('returns null without guessing on non-TV exact ties', () => {
    const nonTvTie = [
      {
        id: 10,
        title: { english: 'Twin Title', romaji: 'Twin Title', native: null },
        synonyms: [],
        episodes: 1,
        format: 'MOVIE',
        popularity: 50000,
      },
      {
        id: 11,
        title: { english: 'Twin Title', romaji: 'Twin Title', native: null },
        synonyms: [],
        episodes: 2,
        format: 'OVA',
        popularity: 20000,
      },
    ];

    assert.deepEqual(resolveAniListMatch(nonTvTie, 'Twin Title'), {
      media: null,
      needsReview: false,
    });
  });

  it('resolves exact-title ties cleanly when expectedEpisodes or minEpisodes uniquely matches', () => {
    const goldenTime = [
      {
        id: 19951,
        title: { english: 'Golden Time', romaji: 'Golden Time', native: null },
        synonyms: [],
        episodes: 1,
        format: 'MOVIE',
        popularity: 5000,
      },
      {
        id: 17895,
        title: { english: 'Golden Time', romaji: 'Golden Time', native: null },
        synonyms: [],
        episodes: 24,
        format: 'TV',
        popularity: 180000,
      },
    ];

    const byExact = resolveAniListMatch(goldenTime, 'Golden Time', {
      expectedEpisodes: 24,
    });
    assert.equal(byExact.media?.id, 17895);
    assert.equal(byExact.needsReview, false);

    const byMin = resolveAniListMatch(goldenTime, 'Golden Time', {
      minEpisodes: 5,
    });
    assert.equal(byMin.media?.id, 17895);
    assert.equal(byMin.needsReview, false);
  });
});

describe('formatCodeCell & buildUnmatchedIssueComment', () => {
  it('safely escapes pipes, newlines, backticks, HTML, and @mentions with zero PII', () => {
    const malicious = '@torvalds | `<script>alert(1)</script>`\nnext line';
    const cell = formatCodeCell(malicious);
    assert.ok(cell.startsWith('``') && !cell.startsWith('```'));
    assert.ok(cell.endsWith('``') && !cell.endsWith('```'));
    assert.ok(cell.includes('\\|'));
    assert.ok(!cell.includes('\n'));

    const edgeBackticks = formatCodeCell('`edge`');
    assert.equal(edgeBackticks, '`` `edge` ``');

    const comment = buildUnmatchedIssueComment({
      unmatched: [{ id: 'row-123', show_name: malicious }],
      mentionHandle: 'raybrook-owner',
      runUrl: 'https://github.com/org/repo/actions/runs/42',
      checkedAtIso: '2026-12-27T19:00:00.000Z',
    });

    assert.ok(comment.startsWith('@raybrook-owner —'));
    assert.ok(comment.includes('| row_id | show_name |'));
    assert.ok(comment.includes('| `row-123` |'));
    assert.ok(!/user_id|email|username|public_uid/i.test(comment));
  });
});

describe('runEnrichment integration (mocked fetch)', () => {
  const baseEnv = {
    SUPABASE_URL: 'https://example.supabase.co/',
    SUPABASE_SERVICE_ROLE_KEY: 'service-role-secret',
    GITHUB_TOKEN: 'gh-token',
    GITHUB_REPOSITORY: 'owner/ray-brook',
  };

  it('patches confident match & confirmed unmatched with is_archived guard and opens GitHub issue', async () => {
    const calls = [];
    const mockFetch = async (url, options = {}) => {
      calls.push({ url, method: options.method || 'GET', body: options.body });

      if (url.includes('/rest/v1/active_shows') && (!options.method || options.method === 'GET')) {
        if (url.includes('media_format=is.null')) {
          return jsonResponse([]);
        }
        assert.ok(
          url.includes(
            'select=id,user_id,show_name,is_archived,total_episodes,latest_episode,media_format,metadata_needs_review,duplicate_of',
          ),
        );
        assert.ok(url.includes('is_archived=eq.true&total_episodes=is.null&metadata_checked_at=is.null'));
        return jsonResponse([
          { id: 'id-1', show_name: 'Frieren', is_archived: true, total_episodes: null },
          { id: 'id-2', show_name: 'JJK S2', is_archived: true, total_episodes: null },
        ]);
      }

      if (url === 'https://graphql.anilist.co') {
        return jsonResponse({
          data: {
            s0: {
              media: [
                {
                  id: 154587,
                  title: { english: 'Frieren', romaji: 'Sousou no Frieren', native: '葬送のフリーレン' },
                  synonyms: [],
                  episodes: 28,
                },
              ],
            },
            s1: {
              media: [
                {
                  id: 113415,
                  title: { english: 'JUJUTSU KAISEN', romaji: 'Jujutsu Kaisen', native: null },
                  synonyms: ['JJK'],
                  episodes: 24,
                },
              ],
            },
          },
        });
      }

      if (options.method === 'PATCH') {
        return new Response(null, { status: 204 });
      }

      if (url.startsWith('https://api.github.com/repos/owner/ray-brook/issues?state=open')) {
        return jsonResponse([]);
      }

      if (url === 'https://api.github.com/repos/owner/ray-brook/issues' && options.method === 'POST') {
        return jsonResponse({ number: 7 }, 201);
      }

      throw new Error(`Unexpected fetch: ${options.method || 'GET'} ${url}`);
    };

    const stats = await runEnrichment({
      fetchImpl: mockFetch,
      env: baseEnv,
      sleepImpl: async () => {},
      logger: { log: () => {}, warn: () => {} },
      now: () => '2026-12-27T19:00:00.000Z',
    });

    assert.equal(stats.fetchedCount, 2);
    assert.equal(stats.matchedCount, 1);
    assert.equal(stats.unmatchedCount, 1);
    assert.equal(stats.deferredCount, 0);

    const patches = calls.filter((c) => c.method === 'PATCH');
    assert.equal(patches.length, 2);
    assert.ok(patches[0].url.includes('id=eq.id-1&is_archived=eq.true'));
    const matchBody = JSON.parse(patches[0].body);
    assert.deepEqual(matchBody, {
      show_name: 'Frieren',
      total_episodes: 28,
      latest_episode: 28,
      metadata_checked_at: '2026-12-27T19:00:00.000Z',
      media_format: '',
      metadata_needs_review: false,
      duplicate_of: null,
    });

    assert.ok(patches[1].url.includes('id=eq.id-2&is_archived=eq.true'));
    assert.deepEqual(JSON.parse(patches[1].body), {
      metadata_checked_at: '2026-12-27T19:00:00.000Z',
    });

    const issuePost = calls.find(
      (c) => c.url === 'https://api.github.com/repos/owner/ray-brook/issues' && c.method === 'POST',
    );
    assert.ok(issuePost);
    const issuePayload = JSON.parse(issuePost.body);
    assert.equal(issuePayload.title, UNMATCHED_ISSUE_TITLE);
    assert.ok(issuePayload.body.includes('@owner —'));
    assert.ok(issuePayload.body.includes('`id-2`'));
    assert.ok(issuePayload.body.includes('`JJK S2`'));
  });

  it('reuses existing open GitHub issue instead of creating duplicates', async () => {
    const calls = [];
    const mockFetch = async (url, options = {}) => {
      calls.push({ url, method: options.method || 'GET', body: options.body });
      if (url.includes('/rest/v1/active_shows') && (!options.method || options.method === 'GET')) {
        return jsonResponse([
          { id: 'id-9', show_name: 'Unknown Title', is_archived: true, total_episodes: null },
        ]);
      }
      if (url === 'https://graphql.anilist.co') {
        return jsonResponse({ data: { s0: { media: [] } } });
      }
      if (options.method === 'PATCH') return new Response(null, { status: 204 });
      if (url.includes('/issues?state=open')) {
        return jsonResponse([{ number: 42, title: UNMATCHED_ISSUE_TITLE }]);
      }
      if (url.endsWith('/issues/42/comments') && options.method === 'POST') {
        return jsonResponse({ id: 999 }, 201);
      }
      throw new Error(`Unexpected fetch: ${options.method || 'GET'} ${url}`);
    };

    await runEnrichment({
      fetchImpl: mockFetch,
      env: { ...baseEnv, GITHUB_ISSUE_MENTION: 'custom-handle' },
      sleepImpl: async () => {},
      logger: { log: () => {}, warn: () => {} },
      now: () => '2026-12-27T19:00:00.000Z',
    });

    const commentCall = calls.find((c) => c.url.endsWith('/issues/42/comments'));
    assert.ok(commentCall);
    assert.ok(JSON.parse(commentCall.body).body.includes('@custom-handle —'));
  });

  it('never stamps metadata_checked_at on AniList HTTP 429', async () => {
    const patches = [];
    const mockFetch = async (url, options = {}) => {
      if (url.includes('/rest/v1/active_shows') && (!options.method || options.method === 'GET')) {
        if (url.includes('media_format=is.null')) return jsonResponse([]);
        return jsonResponse([
          { id: 'id-1', show_name: 'Frieren', is_archived: true, total_episodes: null },
        ]);
      }
      if (url === 'https://graphql.anilist.co') {
        return new Response('Too Many Requests', { status: 429 });
      }
      if (options.method === 'PATCH') {
        patches.push(options.body);
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected fetch: ${options.method || 'GET'} ${url}`);
    };

    const stats = await runEnrichment({
      fetchImpl: mockFetch,
      env: baseEnv,
      sleepImpl: async () => {},
      logger: { log: () => {}, warn: () => {} },
    });

    assert.equal(stats.deferredCount, 1);
    assert.equal(stats.matchedCount, 0);
    assert.equal(stats.unmatchedCount, 0);
    assert.equal(patches.length, 0);
  });

  it('formats AniList media formats consistently with mobile app', () => {
    assert.equal(formatMediaFormat('TV'), 'TV');
    assert.equal(formatMediaFormat('TV_SHORT'), 'TV Short');
    assert.equal(formatMediaFormat('MOVIE'), 'Movie');
    assert.equal(formatMediaFormat('ONA'), 'Ona');
    assert.equal(formatMediaFormat('OVA'), 'Ova');
    assert.equal(formatMediaFormat('SPECIAL'), 'Special');
    assert.equal(formatMediaFormat('MUSIC'), 'Music');
    assert.equal(formatMediaFormat(null), null);
  });

  it('backfills media_format on already-enriched rows without touching episode counts or opening issues', async () => {
    const patches = [];
    const issuePosts = [];
    const mockFetch = async (url, options = {}) => {
      if (url.includes('total_episodes=is.null')) {
        return jsonResponse([]);
      }
      if (url.includes('total_episodes=not.is.null&media_format=is.null')) {
        return jsonResponse([
          { id: 'fmt-1', show_name: 'Frieren', is_archived: true, total_episodes: 28, media_format: null },
          { id: 'fmt-2', show_name: 'Arcane', is_archived: true, total_episodes: 9, media_format: null },
        ]);
      }
      if (url === 'https://graphql.anilist.co') {
        return jsonResponse({
          data: {
            s0: {
              media: [
                {
                  id: 154587,
                  title: { english: 'Frieren', romaji: 'Sousou no Frieren', native: null },
                  synonyms: [],
                  episodes: 28,
                  format: 'TV',
                },
              ],
            },
            s1: { media: [] },
          },
        });
      }
      if (options.method === 'PATCH') {
        patches.push({ url, body: JSON.parse(options.body) });
        return new Response(null, { status: 204 });
      }
      if (url.includes('/issues')) {
        issuePosts.push(url);
        return jsonResponse([]);
      }
      throw new Error(`Unexpected fetch: ${options.method || 'GET'} ${url}`);
    };

    const stats = await runEnrichment({
      fetchImpl: mockFetch,
      env: baseEnv,
      sleepImpl: async () => {},
      logger: { log: () => {}, warn: () => {} },
    });

    assert.equal(stats.matchedCount, 1);
    assert.equal(stats.unmatchedCount, 0);
    assert.equal(issuePosts.length, 0);
    assert.deepEqual(patches[0].body, { media_format: 'TV' });
    assert.deepEqual(patches[1].body, { media_format: '' });
  });

  it('falls back cleanly when media_format column is missing (42703)', async () => {
    let getCalls = 0;
    const patches = [];
    const mockFetch = async (url, options = {}) => {
      if (url.includes('/rest/v1/active_shows') && (!options.method || options.method === 'GET')) {
        getCalls++;
        if (getCalls === 1 && url.includes('media_format')) {
          return new Response('{"code":"42703","message":"column active_shows.media_format does not exist"}', { status: 400 });
        }
        return jsonResponse([
          { id: 'id-1', show_name: 'Frieren', is_archived: true, total_episodes: null },
        ]);
      }
      if (url === 'https://graphql.anilist.co') {
        return jsonResponse({
          data: {
            s0: {
              media: [
                {
                  id: 154587,
                  title: { english: 'Frieren', romaji: 'Sousou no Frieren', native: null },
                  synonyms: [],
                  episodes: 28,
                  format: 'TV',
                },
              ],
            },
          },
        });
      }
      if (options.method === 'PATCH') {
        patches.push(JSON.parse(options.body));
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected fetch: ${options.method || 'GET'} ${url}`);
    };

    const stats = await runEnrichment({
      fetchImpl: mockFetch,
      env: { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_test' },
      sleepImpl: async () => {},
      logger: { log: () => {}, warn: () => {} },
      now: () => '2026-12-28T03:00:00.000Z',
    });

    assert.equal(getCalls, 2);
    assert.equal(stats.matchedCount, 1);
    assert.deepEqual(patches[0], {
      show_name: 'Frieren',
      total_episodes: 28,
      latest_episode: 28,
      metadata_checked_at: '2026-12-28T03:00:00.000Z',
      metadata_needs_review: false,
      duplicate_of: null,
    });
  });

  it('defaults Golden Time TV+Movie tie to TV with metadata_needs_review: true and opens no GitHub issue', async () => {
    const patches = [];
    const issueCalls = [];
    const mockFetch = async (url, options = {}) => {
      if (url.includes('/rest/v1/active_shows') && (!options.method || options.method === 'GET')) {
        if (url.includes('media_format=is.null')) return jsonResponse([]);
        return jsonResponse([
          { id: 'gt-1', show_name: 'Golden Time', is_archived: true, total_episodes: null, latest_episode: 0 },
        ]);
      }
      if (url === 'https://graphql.anilist.co') {
        return jsonResponse({
          data: {
            s0: {
              media: [
                {
                  id: 19951,
                  title: { english: 'Golden Time', romaji: 'Golden Time', native: null },
                  synonyms: [],
                  episodes: 1,
                  format: 'MOVIE',
                  popularity: 5000,
                },
                {
                  id: 17895,
                  title: { english: 'Golden Time', romaji: 'Golden Time', native: null },
                  synonyms: [],
                  episodes: 24,
                  format: 'TV',
                  popularity: 180000,
                },
              ],
            },
          },
        });
      }
      if (options.method === 'PATCH') {
        patches.push(JSON.parse(options.body));
        return new Response(null, { status: 204 });
      }
      if (url.includes('/issues')) {
        issueCalls.push(url);
        return jsonResponse([]);
      }
      throw new Error(`Unexpected fetch: ${options.method || 'GET'} ${url}`);
    };

    const stats = await runEnrichment({
      fetchImpl: mockFetch,
      env: baseEnv,
      sleepImpl: async () => {},
      logger: { log: () => {}, warn: () => {} },
      now: () => '2026-12-28T05:00:00.000Z',
    });

    assert.equal(stats.matchedCount, 1);
    assert.equal(stats.needsReviewCount, 1);
    assert.equal(stats.unmatchedCount, 0);
    assert.equal(issueCalls.length, 0);
    assert.deepEqual(patches[0], {
      show_name: 'Golden Time',
      total_episodes: 24,
      latest_episode: 24,
      metadata_checked_at: '2026-12-28T05:00:00.000Z',
      media_format: 'TV',
      metadata_needs_review: true,
      duplicate_of: null,
    });
  });

  it('uses total_episodes during format-only backfill to pick TV over Movie without flagging review', async () => {
    const patches = [];
    const mockFetch = async (url, options = {}) => {
      if (url.includes('total_episodes=is.null')) return jsonResponse([]);
      if (url.includes('total_episodes=not.is.null&media_format=is.null')) {
        return jsonResponse([
          { id: 'gt-fmt', show_name: 'Golden Time', is_archived: true, total_episodes: 24, latest_episode: 24, media_format: null },
        ]);
      }
      if (url === 'https://graphql.anilist.co') {
        return jsonResponse({
          data: {
            s0: {
              media: [
                {
                  id: 19951,
                  title: { english: 'Golden Time', romaji: 'Golden Time', native: null },
                  synonyms: [],
                  episodes: 1,
                  format: 'MOVIE',
                  popularity: 5000,
                },
                {
                  id: 17895,
                  title: { english: 'Golden Time', romaji: 'Golden Time', native: null },
                  synonyms: [],
                  episodes: 24,
                  format: 'TV',
                  popularity: 180000,
                },
              ],
            },
          },
        });
      }
      if (options.method === 'PATCH') {
        patches.push(JSON.parse(options.body));
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected fetch: ${options.method || 'GET'} ${url}`);
    };

    const stats = await runEnrichment({
      fetchImpl: mockFetch,
      env: baseEnv,
      sleepImpl: async () => {},
      logger: { log: () => {}, warn: () => {} },
    });

    assert.equal(stats.matchedCount, 1);
    assert.equal(stats.needsReviewCount, 0);
    assert.deepEqual(patches[0], { media_format: 'TV' });
  });

  it('falls back cleanly when metadata_needs_review column is missing (42703)', async () => {
    let getCalls = 0;
    const patches = [];
    const mockFetch = async (url, options = {}) => {
      if (url.includes('/rest/v1/active_shows') && (!options.method || options.method === 'GET')) {
        getCalls++;
        if (url.includes('metadata_needs_review')) {
          return new Response('{"code":"42703","message":"column active_shows.metadata_needs_review does not exist"}', { status: 400 });
        }
        if (url.includes('media_format=is.null')) return jsonResponse([]);
        return jsonResponse([
          { id: 'gt-2', show_name: 'Golden Time', is_archived: true, total_episodes: null, latest_episode: 0 },
        ]);
      }
      if (url === 'https://graphql.anilist.co') {
        return jsonResponse({
          data: {
            s0: {
              media: [
                {
                  id: 19951,
                  title: { english: 'Golden Time', romaji: 'Golden Time', native: null },
                  synonyms: [],
                  episodes: 1,
                  format: 'MOVIE',
                  popularity: 5000,
                },
                {
                  id: 17895,
                  title: { english: 'Golden Time', romaji: 'Golden Time', native: null },
                  synonyms: [],
                  episodes: 24,
                  format: 'TV',
                  popularity: 180000,
                },
              ],
            },
          },
        });
      }
      if (options.method === 'PATCH') {
        patches.push(JSON.parse(options.body));
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected fetch: ${options.method || 'GET'} ${url}`);
    };

    const stats = await runEnrichment({
      fetchImpl: mockFetch,
      env: baseEnv,
      sleepImpl: async () => {},
      logger: { log: () => {}, warn: () => {} },
      now: () => '2026-12-28T05:00:00.000Z',
    });

    assert.equal(getCalls, 3);
    assert.equal(stats.matchedCount, 1);
    assert.equal(stats.needsReviewCount, 1);
    assert.deepEqual(patches[0], {
      show_name: 'Golden Time',
      total_episodes: 24,
      latest_episode: 24,
      metadata_checked_at: '2026-12-28T05:00:00.000Z',
      media_format: 'TV',
      duplicate_of: null,
    });
  });

  it('renames primary imports to AniList canonical title while leaving format-only backfill untouched', async () => {
    assert.equal(
      getCanonicalAniListTitle({ title: { english: 'Frieren', romaji: 'Sousou no Frieren' } }, 'fallback'),
      'Frieren',
    );
    assert.equal(
      getCanonicalAniListTitle({ title: { english: null, romaji: 'Sousou no Frieren' } }, 'fallback'),
      'Sousou no Frieren',
    );
    assert.equal(getCanonicalAniListTitle({ title: {} }, 'fallback'), 'fallback');

    const patches = [];
    const mockFetch = async (url, options = {}) => {
      if (url.includes('total_episodes=is.null')) {
        return jsonResponse([
          { id: 'imp-1', user_id: 'u-1', show_name: 'Sousou no Frieren', is_archived: true, total_episodes: null, latest_episode: 0 },
        ]);
      }
      if (url.includes('media_format=is.null')) {
        return jsonResponse([
          { id: 'fmt-1', show_name: 'Sousou no Frieren', is_archived: true, total_episodes: 28, latest_episode: 28, media_format: null },
        ]);
      }
      if (url.includes('user_id=eq.u-1')) {
        return jsonResponse([
          { id: 'imp-1', show_name: 'Sousou no Frieren', is_archived: true },
        ]);
      }
      if (url === 'https://graphql.anilist.co') {
        return jsonResponse({
          data: {
            s0: {
              media: [
                {
                  id: 154587,
                  title: { english: "Frieren: Beyond Journey's End", romaji: 'Sousou no Frieren', native: null },
                  synonyms: [],
                  episodes: 28,
                  format: 'TV',
                },
              ],
            },
          },
        });
      }
      if (options.method === 'PATCH') {
        patches.push({ url, body: JSON.parse(options.body) });
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected fetch: ${options.method || 'GET'} ${url}`);
    };

    const stats = await runEnrichment({
      fetchImpl: mockFetch,
      env: baseEnv,
      sleepImpl: async () => {},
      logger: { log: () => {}, warn: () => {} },
      now: () => '2026-12-29T07:00:00.000Z',
    });

    assert.equal(stats.matchedCount, 2);
    const primaryPatch = patches.find((p) => p.url.includes('id=eq.imp-1'));
    const formatPatch = patches.find((p) => p.url.includes('id=eq.fmt-1'));
    assert.equal(primaryPatch?.body.show_name, "Frieren: Beyond Journey's End");
    assert.deepEqual(formatPatch?.body, { media_format: 'TV' });
  });

  it('flags normalized case-variant duplicates per user without opening GitHub issues', async () => {
    const patches = [];
    const issueCalls = [];
    const mockFetch = async (url, options = {}) => {
      if (url.includes('total_episodes=is.null')) {
        return jsonResponse([
          { id: 'dup-1', user_id: 'u-1', show_name: 'JJK', is_archived: true, total_episodes: null, latest_episode: 0 },
        ]);
      }
      if (url.includes('media_format=is.null')) return jsonResponse([]);
      if (url.includes('user_id=eq.u-1')) {
        return jsonResponse([
          { id: 'watch-1', show_name: 'Jujutsu Kaisen', is_archived: false },
          { id: 'dup-1', show_name: 'JJK', is_archived: true },
        ]);
      }
      if (url === 'https://graphql.anilist.co') {
        return jsonResponse({
          data: {
            s0: {
              media: [
                {
                  id: 113415,
                  title: { english: 'JUJUTSU KAISEN', romaji: 'Jujutsu Kaisen', native: null },
                  synonyms: ['JJK'],
                  episodes: 24,
                  format: 'TV',
                },
              ],
            },
          },
        });
      }
      if (options.method === 'PATCH') {
        patches.push(JSON.parse(options.body));
        return new Response(null, { status: 204 });
      }
      if (url.includes('/issues')) {
        issueCalls.push(url);
        return jsonResponse([]);
      }
      throw new Error(`Unexpected fetch: ${options.method || 'GET'} ${url}`);
    };

    const stats = await runEnrichment({
      fetchImpl: mockFetch,
      env: baseEnv,
      sleepImpl: async () => {},
      logger: { log: () => {}, warn: () => {} },
      now: () => '2026-12-29T07:00:00.000Z',
    });

    assert.equal(stats.matchedCount, 0);
    assert.equal(stats.duplicateCount, 1);
    assert.equal(stats.unmatchedCount, 0);
    assert.equal(issueCalls.length, 0);
    assert.deepEqual(patches[0], {
      metadata_checked_at: '2026-12-29T07:00:00.000Z',
      metadata_needs_review: false,
      duplicate_of: 'Jujutsu Kaisen',
    });
  });

  it('flags same-batch duplicates after the first row renames to the canonical title', async () => {
    const patches = [];
    const mockFetch = async (url, options = {}) => {
      if (url.includes('total_episodes=is.null')) {
        return jsonResponse([
          { id: 'f-1', user_id: 'u-1', show_name: 'Frieren', is_archived: true, total_episodes: null, latest_episode: 0 },
          { id: 'f-2', user_id: 'u-1', show_name: 'Sousou no Frieren', is_archived: true, total_episodes: null, latest_episode: 0 },
        ]);
      }
      if (url.includes('media_format=is.null')) return jsonResponse([]);
      if (url.includes('user_id=eq.u-1')) {
        return jsonResponse([
          { id: 'f-1', show_name: 'Frieren', is_archived: true },
          { id: 'f-2', show_name: 'Sousou no Frieren', is_archived: true },
        ]);
      }
      if (url === 'https://graphql.anilist.co') {
        const frierenMedia = [
          {
            id: 154587,
            title: { english: "Frieren: Beyond Journey's End", romaji: 'Sousou no Frieren', native: null },
            synonyms: ['Frieren'],
            episodes: 28,
            format: 'TV',
          },
        ];
        return jsonResponse({
          data: {
            s0: { media: frierenMedia },
            s1: { media: frierenMedia },
          },
        });
      }
      if (options.method === 'PATCH') {
        patches.push({ url, body: JSON.parse(options.body) });
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected fetch: ${options.method || 'GET'} ${url}`);
    };

    const stats = await runEnrichment({
      fetchImpl: mockFetch,
      env: baseEnv,
      sleepImpl: async () => {},
      logger: { log: () => {}, warn: () => {} },
      now: () => '2026-12-29T07:00:00.000Z',
    });

    assert.equal(stats.matchedCount, 1);
    assert.equal(stats.duplicateCount, 1);
    assert.equal(patches[0].body.show_name, "Frieren: Beyond Journey's End");
    assert.equal(patches[1].body.duplicate_of, "Frieren: Beyond Journey's End");
  });

  it('flags HTTP 409 (23505) collisions cleanly without aborting the batch', async () => {
    const patches = [];
    const mockFetch = async (url, options = {}) => {
      if (url.includes('total_episodes=is.null')) {
        return jsonResponse([
          { id: 'c-1', user_id: 'u-1', show_name: 'Alt Title', is_archived: true, total_episodes: null, latest_episode: 0 },
        ]);
      }
      if (url.includes('media_format=is.null')) return jsonResponse([]);
      if (url.includes('user_id=eq.u-1')) {
        return jsonResponse([]);
      }
      if (url === 'https://graphql.anilist.co') {
        return jsonResponse({
          data: {
            s0: {
              media: [
                {
                  id: 1,
                  title: { english: 'Canonical Name', romaji: 'Canonical Name', native: null },
                  synonyms: ['Alt Title'],
                  episodes: 12,
                  format: 'TV',
                },
              ],
            },
          },
        });
      }
      if (options.method === 'PATCH') {
        const body = JSON.parse(options.body);
        patches.push(body);
        if (body.show_name) {
          return new Response('{"code":"23505","message":"duplicate key value violates unique constraint"}', { status: 409 });
        }
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected fetch: ${options.method || 'GET'} ${url}`);
    };

    const stats = await runEnrichment({
      fetchImpl: mockFetch,
      env: baseEnv,
      sleepImpl: async () => {},
      logger: { log: () => {}, warn: () => {} },
      now: () => '2026-12-29T07:00:00.000Z',
    });

    assert.equal(stats.matchedCount, 0);
    assert.equal(stats.duplicateCount, 1);
    assert.equal(patches.length, 2);
    assert.equal(patches[1].duplicate_of, 'Canonical Name');
  });

  it('falls back cleanly when duplicate_of column is missing (42703)', async () => {
    let getCalls = 0;
    const patches = [];
    const mockFetch = async (url, options = {}) => {
      if (url.includes('/rest/v1/active_shows') && (!options.method || options.method === 'GET')) {
        getCalls++;
        if (url.includes('duplicate_of')) {
          return new Response('{"code":"42703","message":"column active_shows.duplicate_of does not exist"}', { status: 400 });
        }
        if (url.includes('media_format=is.null')) return jsonResponse([]);
        return jsonResponse([
          { id: 'd-1', show_name: 'Sousou no Frieren', is_archived: true, total_episodes: null, latest_episode: 0 },
        ]);
      }
      if (url === 'https://graphql.anilist.co') {
        return jsonResponse({
          data: {
            s0: {
              media: [
                {
                  id: 154587,
                  title: { english: "Frieren: Beyond Journey's End", romaji: 'Sousou no Frieren', native: null },
                  synonyms: [],
                  episodes: 28,
                  format: 'TV',
                },
              ],
            },
          },
        });
      }
      if (options.method === 'PATCH') {
        patches.push(JSON.parse(options.body));
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected fetch: ${options.method || 'GET'} ${url}`);
    };

    const stats = await runEnrichment({
      fetchImpl: mockFetch,
      env: baseEnv,
      sleepImpl: async () => {},
      logger: { log: () => {}, warn: () => {} },
      now: () => '2026-12-29T07:00:00.000Z',
    });

    assert.equal(getCalls, 3);
    assert.equal(stats.matchedCount, 1);
    assert.deepEqual(patches[0], {
      show_name: "Frieren: Beyond Journey's End",
      total_episodes: 28,
      latest_episode: 28,
      metadata_checked_at: '2026-12-29T07:00:00.000Z',
      media_format: 'TV',
      metadata_needs_review: false,
    });
  });

  it('retries with curly apostrophe and defers without stamping if retry hits 429', async () => {
    let anilistCalls = 0;
    const patches = [];
    const mockFetch = async (url, options = {}) => {
      if (url.includes('/rest/v1/active_shows') && (!options.method || options.method === 'GET')) {
        if (url.includes('media_format=is.null')) return jsonResponse([]);
        return jsonResponse([
          { id: 'id-1', show_name: "Kino's Journey", is_archived: true, total_episodes: null },
        ]);
      }
      if (url === 'https://graphql.anilist.co') {
        anilistCalls++;
        if (anilistCalls === 1) {
          return jsonResponse({ data: { s0: { media: [] } } });
        }
        const parsed = JSON.parse(options.body);
        assert.equal(parsed.variables.q0, 'Kino\u2019s Journey');
        return jsonResponse({
          data: {
            s0: {
              media: [
                {
                  id: 486,
                  title: { english: 'Kino\u2019s Journey', romaji: 'Kino no Tabi', native: null },
                  synonyms: [],
                  episodes: 13,
                },
              ],
            },
          },
        });
      }
      if (options.method === 'PATCH') {
        patches.push(JSON.parse(options.body));
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected fetch: ${options.method || 'GET'} ${url}`);
    };

    const stats = await runEnrichment({
      fetchImpl: mockFetch,
      env: { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'key' },
      sleepImpl: async () => {},
      logger: { log: () => {}, warn: () => {} },
      now: () => '2026-12-27T19:00:00.000Z',
    });
    assert.equal(anilistCalls, 2);
    assert.equal(stats.matchedCount, 1);
    assert.equal(patches[0].total_episodes, 13);

    // Now test retry hitting 429
    let anilistRetryFailCalls = 0;
    const failPatches = [];
    const statsFail = await runEnrichment({
      fetchImpl: async (url, options = {}) => {
        if (url.includes('/rest/v1/active_shows') && (!options.method || options.method === 'GET')) {
          if (url.includes('media_format=is.null')) return jsonResponse([]);
          return jsonResponse([
            { id: 'id-1', show_name: "Kino's Journey", is_archived: true, total_episodes: null },
          ]);
        }
        if (url === 'https://graphql.anilist.co') {
          anilistRetryFailCalls++;
          if (anilistRetryFailCalls === 1) return jsonResponse({ data: { s0: { media: [] } } });
          return new Response('Rate limited', { status: 429 });
        }
        if (options.method === 'PATCH') {
          failPatches.push(options.body);
          return new Response(null, { status: 204 });
        }
        throw new Error(`Unexpected fetch: ${options.method || 'GET'} ${url}`);
      },
      env: { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'key' },
      sleepImpl: async () => {},
      logger: { log: () => {}, warn: () => {} },
    });
    assert.equal(statsFail.deferredCount, 1);
    assert.equal(failPatches.length, 0);
  });
});
