import { normalizeTitle } from './mediaParser';

export type ImportMode = 'csv' | 'paste';

export type SkipReason =
  | 'Already in Currently Watching'
  | 'Already in Library'
  | 'Duplicate in import'
  | 'Empty / invalid row';

export interface ExistingShowRecord {
  show_name: string;
  is_archived: boolean;
}

export interface ParsedImportCandidate {
  rowNumber: number;
  rawTitle: string;
  totalEpisodes: number | null;
}

export interface ReadyImportRow {
  rowNumber: number;
  showName: string;
  normalizedKey: string;
  totalEpisodes: number | null;
}

export interface SkippedImportRow {
  rowNumber: number;
  rawTitle: string;
  reason: SkipReason;
}

export interface ImportDryRunPlan {
  ready: ReadyImportRow[];
  skipped: SkippedImportRow[];
  detectedHeader: boolean;
}

const KNOWN_TITLE_HEADERS: ReadonlySet<string> = new Set([
  'show name',
  'show_name',
  'title',
  'anime',
  'anime title',
  'series',
  'series name',
  'series title',
  'name',
]);

const KNOWN_EPISODE_HEADERS: ReadonlySet<string> = new Set([
  'total episodes',
  'total_episodes',
  'episodes',
  'eps',
]);

export const MAX_IMPORT_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 2500;
export const MAX_IMPORT_TITLE_LENGTH = 300;

const MAX_REASONABLE_EPISODES = 10000;
const FORMULA_ESCAPE_PREFIX_RE = /^'\s*[=+\-@\t\r|]/;

function stripBom(text: string): string {
  return text.startsWith('\uFEFF') ? text.slice(1) : text;
}

/**
 * Decodes raw CSV bytes cleanly across UTF-8, UTF-16LE/BE (BOM), and Windows-1252 (Excel ANSI).
 * Prevents replacement characters (``, U+FFFD) on accented/smart-quote titles like `Yakuza Fiancé`.
 */
export function decodeCsvBytes(input: ArrayBuffer | Uint8Array): string {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length >= 2) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) {
      return new TextDecoder('utf-16le').decode(bytes);
    }
    if (bytes[0] === 0xfe && bytes[1] === 0xff) {
      return new TextDecoder('utf-16be').decode(bytes);
    }
  }

  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/**
 * RFC-4180 CSV parser supporting UTF-8 BOM stripping, quoted fields, escaped `""`,
 * commas and embedded newlines inside quoted cells, and CRLF / LF / CR endings.
 * Collapses newlines inside quoted fields to a single space so titles remain single-line.
 * Drops a single trailing empty EOF row created by a final newline while preserving interior blank rows.
 */
export function parseCsvRows(text: string): string[][] {
  const input = stripBom(text);
  if (input.length === 0) return [];

  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];

    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          currentField += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else if (ch === '\r') {
        if (input[i + 1] === '\n') {
          i++;
        }
        currentField += ' ';
      } else if (ch === '\n') {
        currentField += ' ';
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"' && currentField.length === 0) {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentField);
      currentField = '';
    } else if (ch === '\r') {
      if (input[i + 1] === '\n') {
        i++;
      }
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = '';
    } else if (ch === '\n') {
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = '';
    } else {
      currentField += ch;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    rows.push(currentRow);
  }

  return rows;
}

/**
 * Exact lowercase header detection on column 0.
 * Never uses substring `.includes()` so titles like "Show By Rock!!" are not misread as headers.
 */
export function detectHeaderRow(firstRow: string[] | undefined): boolean {
  if (!firstRow || firstRow.length === 0) return false;
  const firstCell = (firstRow[0] ?? '').trim().toLowerCase();
  return KNOWN_TITLE_HEADERS.has(firstCell);
}

/**
 * Parses a strictly positive integer episode count.
 * Converts empty strings, "0", negatives, decimals, non-numeric strings, or out-of-range values to null
 * so those rows enter the Pending background enrichment queue.
 */
export function parsePositiveEpisodes(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = String(raw).trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  if (!Number.isInteger(value) || value <= 0 || value > MAX_REASONABLE_EPISODES) {
    return null;
  }
  return value;
}

/**
 * Extracts raw title candidates from either CSV text or newline-delimited paste text.
 * Preserves verbatim title casing, punctuation, diacritics, and season wording (Zero Display Renaming).
 * Unescapes `sanitizeCsvField`'s synthetic leading single quote only for detected Ray Brook CSV exports.
 */
export function extractImportCandidates(
  input: string,
  mode: ImportMode,
  hasHeader: boolean,
): ParsedImportCandidate[] {
  if (mode === 'paste') {
    const cleaned = stripBom(input);
    if (cleaned.length === 0) return [];

    const lines = cleaned.split(/\r\n|\n|\r/);
    if (cleaned.endsWith('\n') || cleaned.endsWith('\r')) {
      lines.pop();
    }

    const startIdx = hasHeader ? 1 : 0;
    const candidates: ParsedImportCandidate[] = [];
    for (let i = startIdx; i < lines.length; i++) {
      candidates.push({
        rowNumber: i + 1,
        rawTitle: lines[i].trim(),
        totalEpisodes: null,
      });
    }
    return candidates;
  }

  const rows = parseCsvRows(input);
  if (rows.length === 0) return [];

  if (!hasHeader) {
    return rows.map((row, idx) => ({
      rowNumber: idx + 1,
      rawTitle: (row[0] ?? '').trim(),
      totalEpisodes: null,
    }));
  }

  const normalizedHeaders = rows[0].map((cell) => cell.trim().toLowerCase());
  const detectedTitleCol = normalizedHeaders.findIndex((h) => KNOWN_TITLE_HEADERS.has(h));
  const titleColIdx = detectedTitleCol !== -1 ? detectedTitleCol : 0;
  const totalEpColIdx = normalizedHeaders.findIndex((h) => KNOWN_EPISODE_HEADERS.has(h));
  const isRayBrookExport =
    detectedTitleCol !== -1 &&
    totalEpColIdx !== -1 &&
    (normalizedHeaders.includes('collection') || normalizedHeaders.includes('latest episode'));

  const candidates: ParsedImportCandidate[] = [];
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    let rawTitleCell = row[titleColIdx] ?? '';
    if (isRayBrookExport && FORMULA_ESCAPE_PREFIX_RE.test(rawTitleCell)) {
      rawTitleCell = rawTitleCell.slice(1);
    }

    candidates.push({
      rowNumber: i + 1,
      rawTitle: rawTitleCell.trim(),
      totalEpisodes: totalEpColIdx !== -1 ? parsePositiveEpisodes(row[totalEpColIdx]) : null,
    });
  }

  return candidates;
}

/**
 * Computes a dry-run import plan against existing user shows without mutating display names.
 */
export function buildImportDryRunPlan(params: {
  input: string;
  mode: ImportMode;
  hasHeader?: boolean;
  existingShows: ExistingShowRecord[];
}): ImportDryRunPlan {
  const { input, mode, existingShows } = params;

  let detectedHeader = false;
  if (mode === 'csv') {
    const rows = parseCsvRows(input);
    detectedHeader = detectHeaderRow(rows[0]);
  } else {
    const cleaned = stripBom(input);
    if (cleaned.length > 0) {
      const firstLine = cleaned.split(/\r\n|\n|\r/)[0];
      detectedHeader = detectHeaderRow([firstLine]);
    }
  }

  const effectiveHasHeader = params.hasHeader ?? detectedHeader;
  const candidates = extractImportCandidates(input, mode, effectiveHasHeader);
  if (candidates.length > MAX_IMPORT_ROWS) {
    throw new Error(
      `Import exceeds the maximum of ${MAX_IMPORT_ROWS} rows per batch. Please split your list into smaller imports.`,
    );
  }

  const watchingKeys = new Set<string>();
  const libraryKeys = new Set<string>();
  for (const show of existingShows) {
    const norm = normalizeTitle(show.show_name);
    if (!norm) continue;
    if (show.is_archived) {
      libraryKeys.add(norm);
    } else {
      watchingKeys.add(norm);
    }
  }

  const seenImportKeys = new Set<string>();
  const ready: ReadyImportRow[] = [];
  const skipped: SkippedImportRow[] = [];

  for (const candidate of candidates) {
    if (candidate.rawTitle.length > MAX_IMPORT_TITLE_LENGTH) {
      skipped.push({
        rowNumber: candidate.rowNumber,
        rawTitle: `${candidate.rawTitle.slice(0, 80)}...`,
        reason: 'Empty / invalid row',
      });
      continue;
    }

    const norm = normalizeTitle(candidate.rawTitle);
    if (!candidate.rawTitle || !norm) {
      skipped.push({
        rowNumber: candidate.rowNumber,
        rawTitle: candidate.rawTitle || '(empty row)',
        reason: 'Empty / invalid row',
      });
      continue;
    }

    if (watchingKeys.has(norm)) {
      skipped.push({
        rowNumber: candidate.rowNumber,
        rawTitle: candidate.rawTitle,
        reason: 'Already in Currently Watching',
      });
      continue;
    }

    if (libraryKeys.has(norm)) {
      skipped.push({
        rowNumber: candidate.rowNumber,
        rawTitle: candidate.rawTitle,
        reason: 'Already in Library',
      });
      continue;
    }

    if (seenImportKeys.has(norm)) {
      skipped.push({
        rowNumber: candidate.rowNumber,
        rawTitle: candidate.rawTitle,
        reason: 'Duplicate in import',
      });
      continue;
    }

    seenImportKeys.add(norm);
    ready.push({
      rowNumber: candidate.rowNumber,
      showName: candidate.rawTitle,
      normalizedKey: norm,
      totalEpisodes: candidate.totalEpisodes,
    });
  }

  return { ready, skipped, detectedHeader };
}

/**
 * Splits items into fixed-size batches (defaults to 50 rows for Supabase bulk inserts).
 */
export function chunkArray<T>(items: T[], chunkSize = 50): T[][] {
  if (items.length === 0) return [];
  const safeSize = Math.max(1, Math.floor(chunkSize));
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += safeSize) {
    chunks.push(items.slice(i, i + safeSize));
  }
  return chunks;
}

/**
 * Formats skipped rows as copyable plain-text lines for the import preview modal.
 */
export function formatSkippedReport(skipped: SkippedImportRow[]): string {
  return skipped
    .map((item) => `Row ${item.rowNumber}: ${item.rawTitle} — ${item.reason}`)
    .join('\n');
}
