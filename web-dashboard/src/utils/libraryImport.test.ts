import { describe, expect, it } from 'vitest';
import { sanitizeCsvField } from './csv';
import {
  buildImportDryRunPlan,
  chunkArray,
  decodeCsvBytes,
  detectHeaderRow,
  extractImportCandidates,
  formatSkippedReport,
  MAX_IMPORT_ROWS,
  MAX_IMPORT_TITLE_LENGTH,
  parseCsvRows,
  parsePositiveEpisodes,
} from './libraryImport';

describe('parseCsvRows', () => {
  it('strips UTF-8 BOM and parses quoted commas, escaped quotes, and CRLF', () => {
    const csv =
      '\uFEFFShow Name\r\n"Love, Chunibyo & Other Delusions!"\r\n"Attack on ""Titan"""\r\n';
    expect(parseCsvRows(csv)).toEqual([
      ['Show Name'],
      ['Love, Chunibyo & Other Delusions!'],
      ['Attack on "Titan"'],
    ]);
  });

  it('collapses embedded newlines inside quoted cells and preserves interior blank rows', () => {
    const csv = 'Title\n"Line One\nLine Two"\n\nFrieren\n';
    expect(parseCsvRows(csv)).toEqual([
      ['Title'],
      ['Line One Line Two'],
      [''],
      ['Frieren'],
    ]);
  });

  it('returns empty array for empty input', () => {
    expect(parseCsvRows('')).toEqual([]);
    expect(parseCsvRows('\uFEFF')).toEqual([]);
  });
});

describe('detectHeaderRow', () => {
  it('matches known headers exactly (case-insensitive)', () => {
    expect(detectHeaderRow(['Show Name'])).toBe(true);
    expect(detectHeaderRow(['  title  ', 'Episodes'])).toBe(true);
    expect(detectHeaderRow(['show_name'])).toBe(true);
    expect(detectHeaderRow(['Anime Title'])).toBe(true);
    expect(detectHeaderRow(['Series'])).toBe(true);
    expect(detectHeaderRow(['Name'])).toBe(true);
  });

  it('does not misclassify titles containing header words as headers', () => {
    expect(detectHeaderRow(['Show By Rock!!'])).toBe(false);
    expect(detectHeaderRow(['Frieren: Beyond Journey\'s End'])).toBe(false);
    expect(detectHeaderRow(['The Name of the Wind'])).toBe(false);
    expect(detectHeaderRow(undefined)).toBe(false);
    expect(detectHeaderRow([])).toBe(false);
  });
});

describe('parsePositiveEpisodes', () => {
  it('returns strictly positive integers within range', () => {
    expect(parsePositiveEpisodes('28')).toBe(28);
    expect(parsePositiveEpisodes(' 1 ')).toBe(1);
    expect(parsePositiveEpisodes(12)).toBe(12);
    expect(parsePositiveEpisodes(10000)).toBe(10000);
  });

  it('converts empty, zero, negative, non-integer, or invalid values to null', () => {
    expect(parsePositiveEpisodes('')).toBeNull();
    expect(parsePositiveEpisodes('   ')).toBeNull();
    expect(parsePositiveEpisodes('0')).toBeNull();
    expect(parsePositiveEpisodes(0)).toBeNull();
    expect(parsePositiveEpisodes('-5')).toBeNull();
    expect(parsePositiveEpisodes('12.5')).toBeNull();
    expect(parsePositiveEpisodes('12 eps')).toBeNull();
    expect(parsePositiveEpisodes('10001')).toBeNull();
    expect(parsePositiveEpisodes(null)).toBeNull();
    expect(parsePositiveEpisodes(undefined)).toBeNull();
  });
});

describe('extractImportCandidates & Ray Brook CSV round-trip', () => {
  it('round-trips a 5-column Ray Brook export CSV with formula unescaping and 0->null conversion', () => {
    const header = 'Show Name,Latest Episode,Total Episodes,Collection,Last Watched';
    const row1 = [
      sanitizeCsvField("Frieren: Beyond Journey's End"),
      sanitizeCsvField(28),
      sanitizeCsvField(28),
      sanitizeCsvField('Library'),
      sanitizeCsvField('2026-01-01'),
    ].join(',');
    const row2 = [
      sanitizeCsvField('+Tic Elder Sister'),
      sanitizeCsvField(0),
      sanitizeCsvField(0),
      sanitizeCsvField('Library'),
      sanitizeCsvField(''),
    ].join(',');
    const row3 = [
      sanitizeCsvField('-My Dear Moments-'),
      sanitizeCsvField(0),
      sanitizeCsvField(null),
      sanitizeCsvField('Library'),
      sanitizeCsvField(''),
    ].join(',');
    const csv = `\uFEFF${header}\r\n${row1}\r\n${row2}\r\n${row3}\r\n`;

    const candidates = extractImportCandidates(csv, 'csv', true);
    expect(candidates).toEqual([
      { rowNumber: 2, rawTitle: "Frieren: Beyond Journey's End", totalEpisodes: 28 },
      { rowNumber: 3, rawTitle: '+Tic Elder Sister', totalEpisodes: null },
      { rowNumber: 4, rawTitle: '-My Dear Moments-', totalEpisodes: null },
    ]);
  });

  it('does NOT strip leading apostrophe on non-Ray Brook CSVs or paste mode', () => {
    const csv = 'Title\n"\'+Tic Elder Sister"\n';
    expect(extractImportCandidates(csv, 'csv', true)).toEqual([
      { rowNumber: 2, rawTitle: "'+Tic Elder Sister", totalEpisodes: null },
    ]);
    expect(extractImportCandidates("'+Tic Elder Sister\n", 'paste', false)).toEqual([
      { rowNumber: 1, rawTitle: "'+Tic Elder Sister", totalEpisodes: null },
    ]);
  });

  it('handles headerless 1-column CSV ignoring extra columns and episode counts', () => {
    const csv = 'Show By Rock!!,12\nSteins;Gate,24\n';
    expect(extractImportCandidates(csv, 'csv', false)).toEqual([
      { rowNumber: 1, rawTitle: 'Show By Rock!!', totalEpisodes: null },
      { rowNumber: 2, rawTitle: 'Steins;Gate', totalEpisodes: null },
    ]);
  });
});

describe('buildImportDryRunPlan', () => {
  it('auto-detects header, supports manual override, and preserves Zero Display Renaming', () => {
    const csv = '\uFEFFTitle\n"My Fiancé’s Café — 2nd Season"\n"Love, Chunibyo & Other Delusions!"\n';
    const plan = buildImportDryRunPlan({
      input: csv,
      mode: 'csv',
      existingShows: [],
    });

    expect(plan.detectedHeader).toBe(true);
    expect(plan.ready).toHaveLength(2);
    expect(plan.ready[0].showName).toBe('My Fiancé’s Café — 2nd Season');
    expect(plan.ready[1].showName).toBe('Love, Chunibyo & Other Delusions!');
    expect(plan.skipped).toEqual([]);

    const overridden = buildImportDryRunPlan({
      input: 'Show By Rock!!\nFrieren\n',
      mode: 'csv',
      hasHeader: true,
      existingShows: [],
    });
    expect(overridden.detectedHeader).toBe(false);
    expect(overridden.ready).toHaveLength(1);
    expect(overridden.ready[0].showName).toBe('Frieren');
  });

  it('classifies Watching, Library, Duplicate, and Empty rows across case/quotes/diacritics/seasons', () => {
    const paste = [
      'STEINS;GATE',
      'Frieren: Beyond Journey’s End',
      'My Fiance’s Story Season 2',
      'My Fiance\'s Story S2',
      '   ',
      'Mob Psycho 100 II',
    ].join('\r\n') + '\r\n';

    const plan = buildImportDryRunPlan({
      input: paste,
      mode: 'paste',
      existingShows: [
        { show_name: 'Steins;Gate', is_archived: false },
        { show_name: "Frieren: Beyond Journey's End", is_archived: true },
      ],
    });

    expect(plan.detectedHeader).toBe(false);
    expect(plan.ready.map((r) => ({ rowNumber: r.rowNumber, showName: r.showName }))).toEqual([
      { rowNumber: 3, showName: 'My Fiance’s Story Season 2' },
      { rowNumber: 6, showName: 'Mob Psycho 100 II' },
    ]);
    expect(plan.skipped).toEqual([
      { rowNumber: 1, rawTitle: 'STEINS;GATE', reason: 'Already in Currently Watching' },
      { rowNumber: 2, rawTitle: 'Frieren: Beyond Journey’s End', reason: 'Already in Library' },
      { rowNumber: 4, rawTitle: "My Fiance's Story S2", reason: 'Duplicate in import' },
      { rowNumber: 5, rawTitle: '(empty row)', reason: 'Empty / invalid row' },
    ]);
  });

  it('prefers "Already in Currently Watching" when a show exists in both Watching and Library', () => {
    const plan = buildImportDryRunPlan({
      input: 'Frieren\n',
      mode: 'paste',
      existingShows: [
        { show_name: 'frieren', is_archived: true },
        { show_name: 'FRIEREN', is_archived: false },
      ],
    });
    expect(plan.skipped).toEqual([
      { rowNumber: 1, rawTitle: 'Frieren', reason: 'Already in Currently Watching' },
    ]);
  });

  it('throws when import exceeds MAX_IMPORT_ROWS', () => {
    const input = Array.from({ length: MAX_IMPORT_ROWS + 1 }, (_, i) => `Show ${i}`).join('\n');
    expect(() =>
      buildImportDryRunPlan({
        input,
        mode: 'paste',
        existingShows: [],
      }),
    ).toThrow(`Import exceeds the maximum of ${MAX_IMPORT_ROWS} rows per batch.`);
  });

  it('skips titles exceeding MAX_IMPORT_TITLE_LENGTH with truncated preview', () => {
    const longTitle = 'A'.repeat(MAX_IMPORT_TITLE_LENGTH + 1);
    const plan = buildImportDryRunPlan({
      input: `${longTitle}\nFrieren\n`,
      mode: 'paste',
      existingShows: [],
    });
    expect(plan.ready.map((r) => r.showName)).toEqual(['Frieren']);
    expect(plan.skipped).toEqual([
      {
        rowNumber: 1,
        rawTitle: `${'A'.repeat(80)}...`,
        reason: 'Empty / invalid row',
      },
    ]);
  });

  it('round-trips leading-whitespace and pipe formula escapes on Ray Brook CSV exports', () => {
    const exportedCsv = [
      'Show Name,Latest Episode,Total Episodes,Collection,Last Watched',
      `${sanitizeCsvField(' =Evil')},1,1,Library,`,
      `${sanitizeCsvField('|Pipe Title')},2,2,Library,`,
    ].join('\n');

    const candidates = extractImportCandidates(exportedCsv, 'csv', true);
    expect(candidates).toEqual([
      { rowNumber: 2, rawTitle: '=Evil', totalEpisodes: 1 },
      { rowNumber: 3, rawTitle: '|Pipe Title', totalEpisodes: 2 },
    ]);
  });
});

describe('chunkArray & formatSkippedReport', () => {
  it('chunks arrays at 50-row boundaries', () => {
    expect(chunkArray([], 50)).toEqual([]);
    expect(chunkArray(Array.from({ length: 50 }, (_, i) => i), 50).map((c) => c.length)).toEqual([50]);
    expect(chunkArray(Array.from({ length: 51 }, (_, i) => i), 50).map((c) => c.length)).toEqual([50, 1]);
    expect(chunkArray(Array.from({ length: 125 }, (_, i) => i), 50).map((c) => c.length)).toEqual([50, 50, 25]);
  });

  it('formats skipped rows for clipboard export', () => {
    expect(
      formatSkippedReport([
        { rowNumber: 2, rawTitle: 'Steins;Gate', reason: 'Already in Library' },
        { rowNumber: 5, rawTitle: '(empty row)', reason: 'Empty / invalid row' },
      ]),
    ).toBe('Row 2: Steins;Gate — Already in Library\nRow 5: (empty row) — Empty / invalid row');
  });

  it('round-trips the 4-column Library Export CSV cleanly (preserving totals, null, and formula-escaped titles)', () => {
    const exportedCsv = [
      'Show Name,Latest Episode,Total Episodes,Last Watched',
      '"Frieren: Beyond Journey’s End",28,"28","Dec 28, 2026, 4:00 AM"',
      '"\'+Tic Elder Sister",12,"12","Dec 28, 2026, 4:00 AM"',
      '"Unenriched Show",0,"","Dec 28, 2026, 4:00 AM"',
    ].join('\n');

    const plan = buildImportDryRunPlan({
      input: exportedCsv,
      mode: 'csv',
      existingShows: [],
    });

    expect(plan.detectedHeader).toBe(true);
    expect(plan.skipped).toEqual([]);
    expect(plan.ready.map((r) => ({ showName: r.showName, totalEpisodes: r.totalEpisodes }))).toEqual([
      { showName: 'Frieren: Beyond Journey’s End', totalEpisodes: 28 },
      { showName: '+Tic Elder Sister', totalEpisodes: 12 },
      { showName: 'Unenriched Show', totalEpisodes: null },
    ]);
  });
});

describe('decodeCsvBytes', () => {
  it('decodes valid UTF-8 bytes including accented characters, Japanese, and curly quotes', () => {
    const text = 'Yakuza Fiancé: Raise wa Tanin ga Ii\n葬送のフリーレン — Season’s End';
    const bytes = new TextEncoder().encode(text);
    expect(decodeCsvBytes(bytes)).toBe(text);
  });

  it('falls back to windows-1252 on non-UTF-8 bytes (0xE9 -> é, 0x92 -> ’) with zero replacement chars', () => {
    // "Yakuza Fiancé: Raise wa Tanin ga Ii\nIt’s Fine" in Windows-1252
    const raw = 'Yakuza Fianc\xe9: Raise wa Tanin ga Ii\nIt\x92s Fine';
    const bytes = Uint8Array.from(raw, (ch) => ch.charCodeAt(0));
    const decoded = decodeCsvBytes(bytes);
    expect(decoded).toBe('Yakuza Fiancé: Raise wa Tanin ga Ii\nIt’s Fine');
    expect(decoded.includes('\uFFFD')).toBe(false);
  });

  it('decodes UTF-16LE BOM bytes cleanly', () => {
    const text = 'Yakuza Fiancé: Raise wa Tanin ga Ii';
    const buf = new ArrayBuffer(2 + text.length * 2);
    const view = new DataView(buf);
    view.setUint8(0, 0xff);
    view.setUint8(1, 0xfe);
    for (let i = 0; i < text.length; i++) {
      view.setUint16(2 + i * 2, text.charCodeAt(i), true);
    }
    expect(decodeCsvBytes(buf)).toBe(text);
  });
});
