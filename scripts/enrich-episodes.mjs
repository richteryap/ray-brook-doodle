import { appendFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const BATCH_SIZE = 6;
export const BATCH_DELAY_MS = 2500;
export const DEFAULT_BATCH_LIMIT = 120;
export const MIN_BATCH_LIMIT = 1;
export const MAX_BATCH_LIMIT = 180;
export const ANILIST_ENDPOINT = 'https://graphql.anilist.co';
export const UNMATCHED_ISSUE_TITLE = 'Unmatched Library Titles — Needs Review';

const ROMAN_NUMERALS = {
  i: '1',
  ii: '2',
  iii: '3',
  iv: '4',
  v: '5',
  vi: '6',
  vii: '7',
  viii: '8',
  ix: '9',
  x: '10',
};

const APOSTROPHE_RE = /['\u2018\u2019`´]/;

export function clampBatchLimit(raw) {
  if (raw === null || raw === undefined || String(raw).trim() === '') {
    return DEFAULT_BATCH_LIMIT;
  }
  const parsed = Number.parseInt(String(raw).trim(), 10);
  if (!Number.isFinite(parsed)) return DEFAULT_BATCH_LIMIT;
  return Math.max(MIN_BATCH_LIMIT, Math.min(MAX_BATCH_LIMIT, parsed));
}

export function stripDiacritics(text) {
  if (!text) return '';
  return String(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

export function normalizeSeason(str) {
  if (!str) return '';
  return str
    .replace(
      /\bseason\s+(x|ix|viii|vii|vi|v|iv|iii|ii|i)\b/gi,
      (_, r) => `season ${ROMAN_NUMERALS[r.toLowerCase()] || r}`,
    )
    .replace(/\b(\d+)(st|nd|rd|th)\s+season\b/gi, 'season $1')
    .replace(/\bseason\s*[-_.]?\s*0*(\d+)\b/gi, 'season $1')
    .replace(/\bs0*(\d+)\b/gi, 'season $1');
}

export function normalizeTitle(title) {
  if (!title) return '';
  const stripped = String(title)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[\u2018\u2019`´']/g, "'")
    .replace(/[\u201C\u201D"]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();

  return normalizeSeason(stripped).replace(/\s+/g, ' ').trim();
}

export function cleanSearchQuery(title) {
  if (!title) return '';
  return stripDiacritics(title)
    .replace(/[\u2018\u2019`´']/g, "'")
    .replace(/\b(\d+)(st|nd|rd|th)\s+season\b/gi, 'Season $1')
    .replace(
      /\bseason\s+(x|ix|viii|vii|vi|v|iv|iii|ii|i)\b/gi,
      (_, r) => `Season ${ROMAN_NUMERALS[r.toLowerCase()] || r}`,
    )
    .trim();
}

export function formatMediaFormat(rawFormat) {
  if (!rawFormat) return null;
  switch (String(rawFormat).toUpperCase()) {
    case 'TV':
      return 'TV';
    case 'TV_SHORT':
      return 'TV Short';
    case 'MOVIE':
      return 'Movie';
    case 'ONA':
      return 'Ona';
    case 'OVA':
      return 'Ova';
    case 'SPECIAL':
      return 'Special';
    case 'MUSIC':
      return 'Music';
    default: {
      const s = String(rawFormat);
      return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
    }
  }
}

function hasValidEpisodes(media) {
  return (
    typeof media?.episodes === 'number' &&
    Number.isInteger(media.episodes) &&
    media.episodes > 0
  );
}

export function normalizeLooseTitle(title) {
  const norm = normalizeTitle(title);
  if (!norm) return '';
  return norm.replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim();
}

function resolveExactTie(candidates, options = {}) {
  let pool = candidates;

  if (Number.isInteger(options.expectedEpisodes) && options.expectedEpisodes > 0) {
    const byExactEp = pool.filter((m) => m.episodes === options.expectedEpisodes);
    if (byExactEp.length === 1) {
      return { media: byExactEp[0], needsReview: false };
    }
    if (byExactEp.length > 1) {
      pool = byExactEp;
    }
  } else if (Number.isInteger(options.minEpisodes) && options.minEpisodes > 1) {
    const byMinEp = pool.filter(
      (m) => hasValidEpisodes(m) && m.episodes >= options.minEpisodes,
    );
    if (byMinEp.length === 1) {
      return { media: byMinEp[0], needsReview: false };
    }
    if (byMinEp.length > 1) {
      pool = byMinEp;
    }
  }

  const tvCandidates = pool.filter(
    (m) => String(m?.format || '').toUpperCase() === 'TV',
  );
  if (tvCandidates.length === 0) {
    return { media: null, needsReview: false };
  }

  const sortedTv = [...tvCandidates].sort(
    (a, b) => (Number(b?.popularity) || 0) - (Number(a?.popularity) || 0),
  );
  return { media: sortedTv[0], needsReview: true };
}

/**
 * Strict 4-pass canonical match (never falls back to mediaList[0]):
 * Pass 1: exact normalized match against official title.{english,romaji,native}.
 * Pass 2: exact normalized match against synonyms.
 *   - On exact-title ties (Passes 1 & 2): narrow by expectedEpisodes/minEpisodes;
 *     if still tied, default to highest-popularity TV with needsReview: true;
 *     non-TV ties return { media: null, needsReview: false }.
 * Pass 3: punctuation-insensitive match against official titles (only if unique match).
 * Pass 4: punctuation-insensitive match against synonyms (only if unique match).
 */
export function resolveAniListMatch(mediaList, showName, options = {}) {
  const requireEpisodes = options.requireEpisodes !== false;
  const targetNorm = normalizeTitle(showName);
  if (!targetNorm || !Array.isArray(mediaList) || mediaList.length === 0) {
    return { media: null, needsReview: false };
  }

  const validMedia = requireEpisodes
    ? mediaList.filter((m) => hasValidEpisodes(m))
    : mediaList.filter((m) => Boolean(m));
  if (validMedia.length === 0) return { media: null, needsReview: false };

  const getOfficialTitles = (m) =>
    [m?.title?.english, m?.title?.romaji, m?.title?.native].filter(Boolean);
  const getSynonyms = (m) =>
    Array.isArray(m?.synonyms) ? m.synonyms.filter(Boolean) : [];

  const officialMatches = validMedia.filter((m) =>
    getOfficialTitles(m).some((t) => normalizeTitle(t) === targetNorm),
  );
  if (officialMatches.length === 1) {
    return { media: officialMatches[0], needsReview: false };
  }
  if (officialMatches.length > 1) {
    return resolveExactTie(officialMatches, options);
  }

  const synonymMatches = validMedia.filter((m) =>
    getSynonyms(m).some((s) => normalizeTitle(s) === targetNorm),
  );
  if (synonymMatches.length === 1) {
    return { media: synonymMatches[0], needsReview: false };
  }
  if (synonymMatches.length > 1) {
    return resolveExactTie(synonymMatches, options);
  }

  const targetLoose = normalizeLooseTitle(showName);
  if (!targetLoose) return { media: null, needsReview: false };

  const looseOfficialMatches = validMedia.filter((m) =>
    getOfficialTitles(m).some((t) => normalizeLooseTitle(t) === targetLoose),
  );
  if (looseOfficialMatches.length === 1) {
    return { media: looseOfficialMatches[0], needsReview: false };
  }
  if (looseOfficialMatches.length > 1) {
    return { media: null, needsReview: false };
  }

  const looseSynonymMatches = validMedia.filter((m) =>
    getSynonyms(m).some((s) => normalizeLooseTitle(s) === targetLoose),
  );
  return looseSynonymMatches.length === 1
    ? { media: looseSynonymMatches[0], needsReview: false }
    : { media: null, needsReview: false };
}

export function findConfidentAniListMatch(mediaList, showName, options = {}) {
  const res = resolveAniListMatch(mediaList, showName, options);
  return res.needsReview ? null : res.media;
}

/**
 * Formats a value as a safe inline Markdown code span inside a table cell.
 * Escapes pipes, collapses newlines, and fences with enough backticks so `@mentions`,
 * pipes, and HTML tags remain inert literals.
 */
export function formatCodeCell(value) {
  const singleLine = String(value ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\|/g, '\\|')
    .trim();
  const longestBackticks = Math.max(
    0,
    ...(singleLine.match(/`+/g) || []).map((match) => match.length),
  );
  const fence = '`'.repeat(longestBackticks + 1);
  const needsPadding =
    singleLine.startsWith('`') ||
    singleLine.endsWith('`') ||
    singleLine.startsWith(' ') ||
    singleLine.endsWith(' ');
  const content = needsPadding ? ` ${singleLine} ` : singleLine;
  return `${fence}${content}${fence}`;
}

export function buildUnmatchedIssueComment({
  unmatched,
  mentionHandle,
  runUrl,
  checkedAtIso,
}) {
  const safeMention = String(mentionHandle || '').replace(/^@+/, '').trim();
  const lines = [];

  if (safeMention) {
    lines.push(`@${safeMention} — Unmatched library titles need manual matching in Ray Brook.`);
  } else {
    lines.push('Unmatched library titles need manual matching in Ray Brook.');
  }

  lines.push('');
  lines.push(`Checked at: ${checkedAtIso || new Date().toISOString()}`);
  if (runUrl) {
    lines.push(`Workflow run: ${runUrl}`);
  }
  lines.push('');
  lines.push('| row_id | show_name |');
  lines.push('| --- | --- |');
  for (const item of unmatched) {
    lines.push(`| ${formatCodeCell(item.id)} | ${formatCodeCell(item.show_name)} |`);
  }

  return lines.join('\n');
}

function normalizeSupabaseBaseUrl(rawUrl) {
  return String(rawUrl || '')
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/rest\/v1$/i, '');
}

function buildAniListBatchQuery(items) {
  const varDefs = items.map((_, idx) => `$q${idx}: String`).join(', ');
  const selections = items
    .map(
      (_, idx) =>
        `s${idx}: Page(page: 1, perPage: 8) { media(search: $q${idx}, type: ANIME, sort: SEARCH_MATCH) { id title { english romaji native } synonyms status episodes format popularity } }`,
    )
    .join('\n');
  const variables = {};
  for (let i = 0; i < items.length; i++) {
    variables[`q${i}`] = items[i].query;
  }
  return {
    query: `query (${varDefs}) {\n${selections}\n}`,
    variables,
  };
}

async function fetchAniListBatch(items, fetchImpl) {
  const payload = buildAniListBatchQuery(items);
  let res;
  try {
    res = await fetchImpl(ANILIST_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
    });
  } catch (err) {
    return { ok: false, reason: `network error: ${err instanceof Error ? err.message : String(err)}` };
  }

  if (!res.ok) {
    return { ok: false, status: res.status, reason: `HTTP ${res.status}` };
  }

  let json;
  try {
    json = await res.json();
  } catch {
    return { ok: false, reason: 'invalid JSON response from AniList' };
  }

  if (!json?.data || (Array.isArray(json.errors) && json.errors.length > 0)) {
    const firstMsg = json?.errors?.[0]?.message || 'missing data';
    return { ok: false, reason: `AniList GraphQL error: ${firstMsg}` };
  }

  const resultsByIndex = items.map((_, idx) => {
    const media = json.data[`s${idx}`]?.media;
    return Array.isArray(media) ? media : [];
  });
  return { ok: true, resultsByIndex };
}

/**
 * Builds Supabase REST headers for either new opaque secret keys (`sb_secret_...`, apikey only)
 * or legacy JWT `service_role` keys (`eyJ...`, apikey + Authorization Bearer).
 */
export function buildSupabaseHeaders(serviceRoleKey, extra = {}) {
  const headers = { apikey: serviceRoleKey, ...extra };
  if (!serviceRoleKey.startsWith('sb_secret_')) {
    headers.Authorization = `Bearer ${serviceRoleKey}`;
  }
  return headers;
}

export function getCanonicalAniListTitle(media, fallback) {
  const title = media?.title?.english || media?.title?.romaji || '';
  return String(title).trim() || fallback;
}

async function loadUserExistingShows(baseUrl, serviceRoleKey, userId, fetchImpl) {
  const PAGE_SIZE = 1000;
  const collected = [];
  let offset = 0;

  while (true) {
    const url =
      `${baseUrl}/rest/v1/active_shows` +
      `?select=id,show_name,is_archived&user_id=eq.${encodeURIComponent(userId)}` +
      `&order=id.asc&limit=${PAGE_SIZE}&offset=${offset}`;
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: buildSupabaseHeaders(serviceRoleKey, {
        Accept: 'application/json',
      }),
    });
    if (!res.ok) {
      return null;
    }
    const batch = await res.json();
    if (!Array.isArray(batch)) {
      return null;
    }
    collected.push(...batch);
    if (batch.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }

  return collected;
}

async function patchShowRow(baseUrl, serviceRoleKey, id, body, fetchImpl) {
  const url = `${baseUrl}/rest/v1/active_shows?id=eq.${encodeURIComponent(id)}&is_archived=eq.true`;
  const res = await fetchImpl(url, {
    method: 'PATCH',
    headers: buildSupabaseHeaders(serviceRoleKey, {
      'Content-Type': 'application/json',
      Prefer: 'return=minimal',
    }),
    body: JSON.stringify(body),
  });
  if (res.ok) {
    return { ok: true, duplicate: false };
  }
  const errText = await res.text().catch(() => '');
  if (res.status === 409 || errText.includes('23505')) {
    return { ok: false, duplicate: true };
  }
  throw new Error(`Supabase PATCH failed (HTTP ${res.status}) for row ${id}: ${errText}`);
}

async function notifyGitHubIssue({ unmatched, env, fetchImpl, logger, checkedAtIso }) {
  const token = env.GITHUB_TOKEN;
  const repoFull = env.GITHUB_REPOSITORY;
  if (!token || !repoFull || !repoFull.includes('/')) {
    return;
  }

  const [owner, repo] = repoFull.split('/');
  const mentionHandle = (env.GITHUB_ISSUE_MENTION || owner).replace(/^@+/, '');
  const body = buildUnmatchedIssueComment({
    unmatched,
    mentionHandle,
    runUrl: env.GITHUB_RUN_URL || '',
    checkedAtIso,
  });

  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
    'User-Agent': 'ray-brook-enrich-episodes',
  };

  try {
    const listRes = await fetchImpl(
      `https://api.github.com/repos/${owner}/${repo}/issues?state=open&per_page=100`,
      { method: 'GET', headers },
    );
    if (!listRes.ok) {
      logger.warn(`[enrich-episodes] GitHub issue list failed (HTTP ${listRes.status}).`);
      return;
    }

    const issues = await listRes.json();
    const existing = Array.isArray(issues)
      ? issues.find((issue) => !issue.pull_request && issue.title === UNMATCHED_ISSUE_TITLE)
      : null;

    if (existing) {
      const commentRes = await fetchImpl(
        `https://api.github.com/repos/${owner}/${repo}/issues/${existing.number}/comments`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ body }),
        },
      );
      if (!commentRes.ok) {
        logger.warn(`[enrich-episodes] GitHub issue comment failed (HTTP ${commentRes.status}).`);
      }
    } else {
      const createRes = await fetchImpl(
        `https://api.github.com/repos/${owner}/${repo}/issues`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            title: UNMATCHED_ISSUE_TITLE,
            body,
          }),
        },
      );
      if (!createRes.ok) {
        logger.warn(`[enrich-episodes] GitHub issue creation failed (HTTP ${createRes.status}).`);
      }
    }
  } catch (err) {
    logger.warn(
      `[enrich-episodes] GitHub issue notification error: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

function writeStepSummary(summaryPath, stats) {
  if (!summaryPath) return;
  const lines = [
    '### Library Episode Enrichment Summary',
    '',
    `- **Pending fetched:** ${stats.fetchedCount}`,
    `- **Matched:** ${stats.matchedCount}`,
    `- **Needs review (TV default):** ${stats.needsReviewCount}`,
    `- **Flagged duplicates:** ${stats.duplicateCount}`,
    `- **Unmatched:** ${stats.unmatchedCount}`,
    `- **Deferred on rate-limit/error:** ${stats.deferredCount}`,
    '',
  ];
  appendFileSync(summaryPath, lines.join('\n'), 'utf8');
}

export async function runEnrichment(deps = {}) {
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  const env = deps.env ?? process.env;
  const sleepImpl = deps.sleepImpl ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const logger = deps.logger ?? console;
  const now = deps.now ?? (() => new Date().toISOString());

  const baseUrl = normalizeSupabaseBaseUrl(env.SUPABASE_URL);
  const serviceRoleKey = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!baseUrl || !serviceRoleKey) {
    throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY environment variable.');
  }

  const batchLimit = clampBatchLimit(env.BATCH_LIMIT);
  let hasMediaFormatColumn = true;
  let hasNeedsReviewColumn = true;
  let hasDuplicateOfColumn = true;
  let fetchRes;

  while (true) {
    const selectCols = [
      'id',
      'user_id',
      'show_name',
      'is_archived',
      'total_episodes',
      'latest_episode',
      ...(hasMediaFormatColumn ? ['media_format'] : []),
      ...(hasNeedsReviewColumn ? ['metadata_needs_review'] : []),
      ...(hasDuplicateOfColumn ? ['duplicate_of'] : []),
    ].join(',');

    fetchRes = await fetchImpl(
      `${baseUrl}/rest/v1/active_shows` +
        `?select=${selectCols}` +
        `&is_archived=eq.true&total_episodes=is.null&metadata_checked_at=is.null` +
        `&order=updated_at.asc&limit=${batchLimit}`,
      {
        method: 'GET',
        headers: buildSupabaseHeaders(serviceRoleKey, {
          Accept: 'application/json',
        }),
      },
    );

    if (fetchRes.ok) break;

    const errText = await fetchRes.text().catch(() => '');
    if (hasDuplicateOfColumn && /duplicate_of/i.test(errText)) {
      hasDuplicateOfColumn = false;
      continue;
    }
    if (hasNeedsReviewColumn && /metadata_needs_review/i.test(errText)) {
      hasNeedsReviewColumn = false;
      continue;
    }
    if (hasMediaFormatColumn && /media_format/i.test(errText)) {
      hasMediaFormatColumn = false;
      continue;
    }
    if (errText.includes('42703')) {
      if (hasDuplicateOfColumn) {
        hasDuplicateOfColumn = false;
        continue;
      }
      if (hasNeedsReviewColumn) {
        hasNeedsReviewColumn = false;
        continue;
      }
      if (hasMediaFormatColumn) {
        hasMediaFormatColumn = false;
        continue;
      }
    }
    if (errText.includes('42703') || /metadata_checked_at/i.test(errText)) {
      throw new Error(
        'Column active_shows.metadata_checked_at is missing. Run: ALTER TABLE active_shows ADD COLUMN IF NOT EXISTS metadata_checked_at timestamptz;',
      );
    }
    throw new Error(`Supabase GET failed (HTTP ${fetchRes.status}): ${errText}`);
  }

  const primaryRows = await fetchRes.json();
  const rows = Array.isArray(primaryRows) ? [...primaryRows] : [];

  if (hasMediaFormatColumn && rows.length < batchLimit) {
    const remaining = batchLimit - rows.length;
    const formatSelectCols = [
      'id',
      'show_name',
      'is_archived',
      'total_episodes',
      'latest_episode',
      'media_format',
      ...(hasNeedsReviewColumn ? ['metadata_needs_review'] : []),
    ].join(',');
    const formatRes = await fetchImpl(
      `${baseUrl}/rest/v1/active_shows` +
        `?select=${formatSelectCols}` +
        `&is_archived=eq.true&total_episodes=not.is.null&media_format=is.null` +
        `&order=updated_at.asc&limit=${remaining}`,
      {
        method: 'GET',
        headers: buildSupabaseHeaders(serviceRoleKey, {
          Accept: 'application/json',
        }),
      },
    );
    if (formatRes.ok) {
      const formatRows = await formatRes.json();
      if (Array.isArray(formatRows)) {
        rows.push(...formatRows);
      }
    }
  }

  if (rows.length === 0) {
    const emptyStats = {
      fetchedCount: 0,
      matchedCount: 0,
      needsReviewCount: 0,
      duplicateCount: 0,
      unmatchedCount: 0,
      deferredCount: 0,
      unmatched: [],
    };
    writeStepSummary(env.GITHUB_STEP_SUMMARY, emptyStats);
    logger.log('[enrich-episodes] No pending archived titles found.');
    return emptyStats;
  }

  let matchedCount = 0;
  let needsReviewCount = 0;
  let duplicateCount = 0;
  let deferredCount = 0;
  const unmatched = [];
  const userShowsCache = new Map();
  const groupsByNorm = new Map();

  for (const row of rows) {
    const normKey = normalizeTitle(row.show_name);
    if (!normKey) {
      const checkedAtIso = now();
      await patchShowRow(
        baseUrl,
        serviceRoleKey,
        row.id,
        { metadata_checked_at: checkedAtIso },
        fetchImpl,
      );
      unmatched.push({ id: row.id, show_name: row.show_name });
      continue;
    }

    const existing = groupsByNorm.get(normKey);
    if (existing) {
      existing.rows.push(row);
    } else {
      groupsByNorm.set(normKey, {
        normKey,
        sampleShowName: row.show_name,
        query: cleanSearchQuery(row.show_name),
        rows: [row],
      });
    }
  }

  const uniqueGroups = Array.from(groupsByNorm.values());
  const chunks = [];
  for (let i = 0; i < uniqueGroups.length; i += BATCH_SIZE) {
    chunks.push(uniqueGroups.slice(i, i + BATCH_SIZE));
  }

  for (let chunkIdx = 0; chunkIdx < chunks.length; chunkIdx++) {
    if (chunkIdx > 0) {
      await sleepImpl(BATCH_DELAY_MS);
    }

    const chunk = chunks[chunkIdx];
    const batchResult = await fetchAniListBatch(chunk, fetchImpl);
    if (!batchResult.ok) {
      logger.warn(
        `[enrich-episodes] Stopping batch ${chunkIdx + 1}/${chunks.length} without stamping metadata_checked_at (${batchResult.reason}).`,
      );
      for (let remainingIdx = chunkIdx; remainingIdx < chunks.length; remainingIdx++) {
        for (const group of chunks[remainingIdx]) {
          deferredCount += group.rows.length;
        }
      }
      break;
    }

    const resolvedLists = new Array(chunk.length);
    const retryEntries = [];

    for (let i = 0; i < chunk.length; i++) {
      const mediaList = batchResult.resultsByIndex[i];
      resolvedLists[i] = mediaList;
      if (mediaList.length === 0 && APOSTROPHE_RE.test(chunk[i].sampleShowName)) {
        retryEntries.push({
          chunkIndex: i,
          query: chunk[i].query.replace(/'/g, '\u2019'),
        });
      }
    }

    const deferredIndices = new Set();
    if (retryEntries.length > 0) {
      const retryResult = await fetchAniListBatch(retryEntries, fetchImpl);
      if (!retryResult.ok) {
        logger.warn(
          `[enrich-episodes] Curly-apostrophe retry failed (${retryResult.reason}); deferring ${retryEntries.length} title(s).`,
        );
        for (const entry of retryEntries) {
          deferredIndices.add(entry.chunkIndex);
        }
      } else {
        for (let r = 0; r < retryEntries.length; r++) {
          resolvedLists[retryEntries[r].chunkIndex] = retryResult.resultsByIndex[r];
        }
      }
    }

    const checkedAtIso = now();
    for (let i = 0; i < chunk.length; i++) {
      const group = chunk[i];
      if (deferredIndices.has(i)) {
        deferredCount += group.rows.length;
        continue;
      }

      for (const row of group.rows) {
        const isFormatOnlyBackfill = row.total_episodes !== null && row.total_episodes !== undefined;
        if (isFormatOnlyBackfill) {
          let formatRes = resolveAniListMatch(resolvedLists[i], group.sampleShowName, {
            expectedEpisodes: row.total_episodes,
          });
          if (!formatRes.media) {
            formatRes = resolveAniListMatch(resolvedLists[i], group.sampleShowName, {
              requireEpisodes: false,
              expectedEpisodes: row.total_episodes,
            });
          }
          const resolvedFormat = formatRes.media
            ? formatMediaFormat(formatRes.media.format)
            : null;
          const formatPatch = { media_format: resolvedFormat ?? '' };
          if (hasNeedsReviewColumn && formatRes.needsReview && resolvedFormat) {
            formatPatch.metadata_needs_review = true;
            needsReviewCount++;
          }
          await patchShowRow(
            baseUrl,
            serviceRoleKey,
            row.id,
            formatPatch,
            fetchImpl,
          );
          if (resolvedFormat) matchedCount++;
          continue;
        }

        const epRes = resolveAniListMatch(resolvedLists[i], group.sampleShowName, {
          minEpisodes: row.latest_episode > 1 ? row.latest_episode : undefined,
        });
        if (epRes.media) {
          const canonicalTitle = getCanonicalAniListTitle(epRes.media, row.show_name);
          const canonicalNorm = normalizeTitle(canonicalTitle);

          const flagDuplicate = async (duplicateLabel) => {
            const dupPatch = { metadata_checked_at: checkedAtIso };
            if (hasNeedsReviewColumn) {
              dupPatch.metadata_needs_review = false;
            }
            if (hasDuplicateOfColumn) {
              dupPatch.duplicate_of = duplicateLabel;
            }
            await patchShowRow(baseUrl, serviceRoleKey, row.id, dupPatch, fetchImpl);
            duplicateCount++;
          };

          if (row.user_id) {
            if (!userShowsCache.has(row.user_id)) {
              try {
                const existing = await loadUserExistingShows(
                  baseUrl,
                  serviceRoleKey,
                  row.user_id,
                  fetchImpl,
                );
                userShowsCache.set(row.user_id, existing);
              } catch {
                userShowsCache.set(row.user_id, null);
              }
            }

            const userShows = userShowsCache.get(row.user_id);
            if (Array.isArray(userShows)) {
              const dup = userShows.find(
                (s) =>
                  s.id !== row.id &&
                  normalizeTitle(s.show_name) === canonicalNorm,
              );
              if (dup) {
                await flagDuplicate(dup.show_name || canonicalTitle);
                continue;
              }
            }
          }

          const patchBody = {
            show_name: canonicalTitle,
            total_episodes: epRes.media.episodes,
            latest_episode: epRes.media.episodes,
            metadata_checked_at: checkedAtIso,
          };
          if (hasMediaFormatColumn) {
            patchBody.media_format = formatMediaFormat(epRes.media.format) ?? '';
          }
          if (hasNeedsReviewColumn) {
            patchBody.metadata_needs_review = Boolean(epRes.needsReview);
          }
          if (hasDuplicateOfColumn) {
            patchBody.duplicate_of = null;
          }

          const patchRes = await patchShowRow(
            baseUrl,
            serviceRoleKey,
            row.id,
            patchBody,
            fetchImpl,
          );
          if (patchRes.duplicate) {
            await flagDuplicate(canonicalTitle);
            continue;
          }

          if (row.user_id) {
            const cachedShows = userShowsCache.get(row.user_id);
            if (Array.isArray(cachedShows)) {
              const localEntry = cachedShows.find((s) => s.id === row.id);
              if (localEntry) {
                localEntry.show_name = canonicalTitle;
              } else {
                cachedShows.push({
                  id: row.id,
                  show_name: canonicalTitle,
                  is_archived: true,
                });
              }
            }
          }

          matchedCount++;
          if (epRes.needsReview) needsReviewCount++;
        } else {
          await patchShowRow(
            baseUrl,
            serviceRoleKey,
            row.id,
            { metadata_checked_at: checkedAtIso },
            fetchImpl,
          );
          unmatched.push({ id: row.id, show_name: row.show_name });
        }
      }
    }
  }

  const checkedAtIso = now();
  if (unmatched.length > 0) {
    await notifyGitHubIssue({ unmatched, env, fetchImpl, logger, checkedAtIso });
  }

  const stats = {
    fetchedCount: rows.length,
    matchedCount,
    needsReviewCount,
    duplicateCount,
    unmatchedCount: unmatched.length,
    deferredCount,
    unmatched,
  };
  writeStepSummary(env.GITHUB_STEP_SUMMARY, stats);
  logger.log(
    `[enrich-episodes] Done: fetched=${stats.fetchedCount} matched=${stats.matchedCount} needsReview=${stats.needsReviewCount} duplicates=${stats.duplicateCount} unmatched=${stats.unmatchedCount} deferred=${stats.deferredCount}`,
  );
  return stats;
}

const isDirectExecution =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectExecution) {
  runEnrichment().catch((err) => {
    console.error(
      `[enrich-episodes] Fatal error: ${err instanceof Error ? err.message : String(err)}`,
    );
    process.exitCode = 1;
  });
}
