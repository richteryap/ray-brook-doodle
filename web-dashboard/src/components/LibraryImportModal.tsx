"use client";

import { useState, useEffect, useRef } from "react";
import {
  X,
  Upload,
  FileText,
  Info,
  Loader2,
  Copy,
  Check,
  AlertTriangle,
  CheckCircle2,
  ArrowLeft,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import {
  type ImportMode,
  type SkipReason,
  type ExistingShowRecord,
  type ReadyImportRow,
  type SkippedImportRow,
  type ImportDryRunPlan,
  MAX_IMPORT_FILE_BYTES,
  parseCsvRows,
  decodeCsvBytes,
  detectHeaderRow,
  buildImportDryRunPlan,
  chunkArray,
  formatSkippedReport,
} from "@/utils/libraryImport";

export interface LibraryImportModalProps {
  isOpen: boolean;
  userId: string;
  onClose: () => void;
  onImportComplete: (summary: {
    imported: number;
    skipped: number;
    missingMetadataColumn: boolean;
  }) => void;
}

type ModalStep = "input" | "preview" | "importing" | "done";

const PAGE_SIZE = 1000;
const CHUNK_SIZE = 50;
const PREVIEW_SAMPLE_LIMIT = 10;

function isMissingMetadataColumnError(
  err: { code?: string | null; message?: string | null } | null | undefined,
): boolean {
  if (!err) return false;
  return (
    err.code === "42703" ||
    /metadata_checked_at/i.test(err.message || "")
  );
}

function getSkipBadgeClasses(reason: SkipReason): string {
  switch (reason) {
    case "Already in Currently Watching":
      return "bg-blue-50 border-blue-200 text-blue-700";
    case "Already in Library":
      return "bg-slate-100 border-slate-200 text-slate-600";
    case "Duplicate in import":
      return "bg-amber-50 border-amber-200 text-amber-700";
    case "Empty / invalid row":
      return "bg-red-50 border-red-200 text-red-700";
  }
}

function detectHeaderForInput(text: string, mode: ImportMode): boolean {
  if (!text) return false;
  if (mode === "csv") {
    const rows = parseCsvRows(text);
    return detectHeaderRow(rows[0]);
  }
  const cleaned = text.startsWith("\uFEFF") ? text.slice(1) : text;
  const firstLine = cleaned.split(/\r\n|\n|\r/)[0];
  return detectHeaderRow(firstLine !== undefined ? [firstLine] : undefined);
}

function buildInsertPayload(
  row: ReadyImportRow,
  userId: string,
  nowIso: string,
  includeMetadataColumn: boolean,
) {
  const base = {
    user_id: userId,
    show_name: row.showName,
    latest_episode: row.totalEpisodes ?? 0,
    total_episodes: row.totalEpisodes,
    is_archived: true,
    updated_at: nowIso,
  };
  if (includeMetadataColumn) {
    return {
      ...base,
      metadata_checked_at: row.totalEpisodes !== null ? nowIso : null,
    };
  }
  return base;
}

export default function LibraryImportModal({
  isOpen,
  userId,
  onClose,
  onImportComplete,
}: LibraryImportModalProps) {
  const [step, setStep] = useState<ModalStep>("input");
  const [mode, setMode] = useState<ImportMode>("csv");
  const [csvText, setCsvText] = useState("");
  const [csvFileName, setCsvFileName] = useState<string | null>(null);
  const [pasteText, setPasteText] = useState("");
  const [hasHeader, setHasHeader] = useState(false);

  const [previewLoading, setPreviewLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [plan, setPlan] = useState<ImportDryRunPlan | null>(null);

  const [importedCount, setImportedCount] = useState(0);
  const [processedCount, setProcessedCount] = useState(0);
  const [finalSkipped, setFinalSkipped] = useState<SkippedImportRow[]>([]);
  const [missingMetadataColumn, setMissingMetadataColumn] = useState(false);
  const [copiedSkipped, setCopiedSkipped] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const hasHeaderManuallySetRef = useRef(false);

  const resetState = () => {
    setStep("input");
    setMode("csv");
    setCsvText("");
    setCsvFileName(null);
    setPasteText("");
    setHasHeader(false);
    hasHeaderManuallySetRef.current = false;
    setPreviewLoading(false);
    setError(null);
    setPlan(null);
    setImportedCount(0);
    setProcessedCount(0);
    setFinalSkipped([]);
    setMissingMetadataColumn(false);
    setCopiedSkipped(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  useEffect(() => {
    if (isOpen) {
      resetState();
    }
  }, [isOpen]);

  const handleDone = () => {
    onImportComplete({
      imported: importedCount,
      skipped: finalSkipped.length,
      missingMetadataColumn,
    });
    onClose();
  };

  const handleClose = () => {
    if (step === "importing") return;
    if (step === "done") {
      handleDone();
      return;
    }
    onClose();
  };

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && step !== "importing") {
        if (step === "done") {
          onImportComplete({
            imported: importedCount,
            skipped: finalSkipped.length,
            missingMetadataColumn,
          });
        }
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    isOpen,
    step,
    importedCount,
    finalSkipped.length,
    missingMetadataColumn,
    onImportComplete,
    onClose,
  ]);

  if (!isOpen) return null;

  const activeInput = mode === "csv" ? csvText : pasteText;

  const handleModeChange = (nextMode: ImportMode) => {
    setMode(nextMode);
    setError(null);
    hasHeaderManuallySetRef.current = false;
    const nextText = nextMode === "csv" ? csvText : pasteText;
    setHasHeader(detectHeaderForInput(nextText, nextMode));
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setError(null);
    hasHeaderManuallySetRef.current = false;
    const file = e.target.files?.[0];
    if (!file) {
      setCsvText("");
      setCsvFileName(null);
      setHasHeader(false);
      return;
    }

    if (file.size > MAX_IMPORT_FILE_BYTES) {
      setError(
        "CSV file exceeds the 2 MB size limit. Please split it into smaller files.",
      );
      setCsvText("");
      setCsvFileName(null);
      setHasHeader(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      return;
    }

    try {
      const content = decodeCsvBytes(await file.arrayBuffer());
      setCsvText(content);
      setCsvFileName(file.name);
      setHasHeader(detectHeaderForInput(content, "csv"));
    } catch {
      setError("Could not read the selected file. Please try again.");
      setCsvText("");
      setCsvFileName(null);
      setHasHeader(false);
    }
  };

  const handlePasteChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const nextText = e.target.value;
    setPasteText(nextText);
    setError(null);
    if (!hasHeaderManuallySetRef.current) {
      setHasHeader(detectHeaderForInput(nextText, "paste"));
    }
  };

  const handlePreview = async () => {
    if (!activeInput.trim()) {
      setError(
        mode === "csv"
          ? "Please upload a CSV file before previewing."
          : "Please paste at least one anime title before previewing.",
      );
      return;
    }

    if (new TextEncoder().encode(activeInput).byteLength > MAX_IMPORT_FILE_BYTES) {
      setError(
        "Import text exceeds the 2 MB size limit. Please split it into smaller batches.",
      );
      return;
    }

    setPreviewLoading(true);
    setError(null);

    try {
      const existingShows: ExistingShowRecord[] = [];
      let offset = 0;

      while (true) {
        const { data, error: fetchError } = await supabase
          .from("active_shows")
          .select("show_name, is_archived")
          .eq("user_id", userId)
          .order("id", { ascending: true })
          .range(offset, offset + PAGE_SIZE - 1);

        if (fetchError) {
          throw new Error(
            fetchError.message || "Failed to load your existing watchlist.",
          );
        }

        const batch = (data as ExistingShowRecord[]) || [];
        existingShows.push(...batch);
        if (batch.length < PAGE_SIZE) break;
        offset += PAGE_SIZE;
      }

      const dryRun = buildImportDryRunPlan({
        input: activeInput,
        mode,
        hasHeader,
        existingShows,
      });

      setPlan(dryRun);
      setStep("preview");
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : "Failed to build import preview. Please try again.";
      setError(message);
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleConfirmImport = async () => {
    if (!plan || plan.ready.length === 0) return;

    setStep("importing");
    setError(null);
    setImportedCount(0);
    setProcessedCount(0);

    const chunks = chunkArray(plan.ready, CHUNK_SIZE);
    const nowIso = new Date().toISOString();

    let includeMetadataColumn = true;
    let detectedMissingMetadata = false;
    let totalImported = 0;
    let totalProcessed = 0;
    const accumulatedSkipped: SkippedImportRow[] = [...plan.skipped];

    const insertSingleRow = async (row: ReadyImportRow) => {
      let result = await supabase
        .from("active_shows")
        .insert(buildInsertPayload(row, userId, nowIso, includeMetadataColumn));

      if (result.error && isMissingMetadataColumnError(result.error)) {
        includeMetadataColumn = false;
        detectedMissingMetadata = true;
        result = await supabase
          .from("active_shows")
          .insert(buildInsertPayload(row, userId, nowIso, false));
      }

      if (!result.error) {
        totalImported += 1;
        return;
      }

      if (result.error.code === "23505") {
        accumulatedSkipped.push({
          rowNumber: row.rowNumber,
          rawTitle: row.showName,
          reason: "Already in Library",
        });
        return;
      }

      throw new Error(
        result.error.message || `Failed to import "${row.showName}".`,
      );
    };

    try {
      for (const chunk of chunks) {
        let payload = chunk.map((row) =>
          buildInsertPayload(row, userId, nowIso, includeMetadataColumn),
        );

        let result = await supabase.from("active_shows").insert(payload);

        if (result.error && isMissingMetadataColumnError(result.error)) {
          includeMetadataColumn = false;
          detectedMissingMetadata = true;
          payload = chunk.map((row) =>
            buildInsertPayload(row, userId, nowIso, false),
          );
          result = await supabase.from("active_shows").insert(payload);
        }

        if (!result.error) {
          totalImported += chunk.length;
        } else if (result.error.code === "23505") {
          for (const row of chunk) {
            await insertSingleRow(row);
          }
        } else {
          throw new Error(
            result.error.message || "Failed to import batch into your Library.",
          );
        }

        totalProcessed += chunk.length;
        setImportedCount(totalImported);
        setProcessedCount(totalProcessed);
      }

      setFinalSkipped(accumulatedSkipped);
      setMissingMetadataColumn(detectedMissingMetadata);
      setStep("done");
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : "An unexpected error occurred during import.";
      setError(message);
      setImportedCount(totalImported);
      setProcessedCount(totalProcessed);
      setFinalSkipped(accumulatedSkipped);
      setMissingMetadataColumn(detectedMissingMetadata);
      setStep(totalImported > 0 ? "done" : "preview");
    }
  };

  const handleCopySkipped = async (rows: SkippedImportRow[]) => {
    try {
      await navigator.clipboard.writeText(formatSkippedReport(rows));
      setCopiedSkipped(true);
      setTimeout(() => setCopiedSkipped(false), 2000);
    } catch {
      // Clipboard API may be unavailable in insecure contexts
    }
  };

  const totalReady = plan?.ready.length ?? 0;
  const progressPercent =
    totalReady > 0 ? Math.min(100, Math.round((processedCount / totalReady) * 100)) : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && step !== "importing") {
          handleClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="library-import-modal-title"
        className="w-full max-w-2xl max-h-[90vh] bg-white rounded-3xl border border-slate-100 shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-6 py-5 border-b border-slate-100 bg-slate-50/50 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h2
              id="library-import-modal-title"
              className="text-xl font-bold text-slate-900"
            >
              Import Library Data
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Bulk import completed anime titles into your Library
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={step === "importing"}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition-colors disabled:opacity-40 cursor-pointer"
            aria-label="Close import modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {error && (
            <div className="bg-red-50 border border-red-200 text-red-700 text-sm p-3.5 rounded-xl font-medium">
              {error}
            </div>
          )}

          {/* STEP 1: INPUT */}
          {step === "input" && (
            <>
              <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex items-start gap-2.5">
                <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <p className="text-xs font-medium text-amber-900 leading-relaxed">
                  Use full official anime titles (avoid shorthand like
                  &lsquo;JJK S2&rsquo;) so episode counts match automatically.
                </p>
              </div>

              {/* Mode Tabs */}
              <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl">
                <button
                  type="button"
                  onClick={() => handleModeChange("csv")}
                  className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg text-sm font-bold transition-colors cursor-pointer ${
                    mode === "csv"
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  <Upload className="w-4 h-4" />
                  Upload CSV
                </button>
                <button
                  type="button"
                  onClick={() => handleModeChange("paste")}
                  className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg text-sm font-bold transition-colors cursor-pointer ${
                    mode === "paste"
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  <FileText className="w-4 h-4" />
                  Paste Titles
                </button>
              </div>

              {mode === "csv" ? (
                <div className="space-y-2.5">
                  <label className="block border-2 border-dashed border-slate-200 hover:border-slate-400 rounded-2xl p-6 text-center transition-colors cursor-pointer bg-slate-50/60">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".csv,text/csv"
                      onChange={handleFileChange}
                      className="hidden"
                    />
                    <div className="w-11 h-11 mx-auto rounded-xl bg-white border border-slate-200 flex items-center justify-center mb-2.5">
                      <Upload className="w-5 h-5 text-slate-600" />
                    </div>
                    {csvFileName ? (
                      <>
                        <p className="text-sm font-bold text-slate-900 truncate">
                          {csvFileName}
                        </p>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Click to replace CSV file
                        </p>
                      </>
                    ) : (
                      <>
                        <p className="text-sm font-bold text-slate-900">
                          Choose a CSV file
                        </p>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Supports Google Sheets 1-column CSVs and Ray Brook
                          Export CSVs
                        </p>
                      </>
                    )}
                  </label>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <label
                    htmlFor="paste-titles-textarea"
                    className="block text-xs font-bold text-slate-700 uppercase tracking-wider"
                  >
                    Titles (1 per line)
                  </label>
                  <textarea
                    id="paste-titles-textarea"
                    value={pasteText}
                    onChange={handlePasteChange}
                    rows={8}
                    placeholder={
                      "Frieren: Beyond Journey's End\nSteins;Gate\nVinland Saga Season 2"
                    }
                    className="w-full px-3.5 py-3 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-900 font-medium focus:outline-none focus:border-slate-900 focus:ring-1 focus:ring-slate-900 transition-all resize-y"
                  />
                </div>
              )}

              <label className="inline-flex items-center gap-2.5 text-sm font-medium text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={hasHeader}
                  onChange={(e) => {
                    hasHeaderManuallySetRef.current = true;
                    setHasHeader(e.target.checked);
                  }}
                  className="w-4 h-4 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                />
                First row is a header
              </label>
            </>
          )}

          {/* STEP 2: DRY-RUN PREVIEW */}
          {step === "preview" && plan && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div className="bg-emerald-50 border border-emerald-100 rounded-2xl p-4">
                  <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                    Ready to Import
                  </p>
                  <p className="text-3xl font-bold text-emerald-900 mt-1">
                    {plan.ready.length}
                  </p>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4">
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-600">
                    Skipped
                  </p>
                  <p className="text-3xl font-bold text-slate-900 mt-1">
                    {plan.skipped.length}
                  </p>
                </div>
              </div>

              {plan.ready.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Ready Preview
                  </h3>
                  <div className="border border-slate-100 rounded-2xl divide-y divide-slate-100 overflow-hidden bg-white">
                    {plan.ready.slice(0, PREVIEW_SAMPLE_LIMIT).map((row) => (
                      <div
                        key={`${row.rowNumber}-${row.normalizedKey}`}
                        className="px-3.5 py-2.5 flex items-center justify-between gap-2"
                      >
                        <p className="text-sm font-bold text-slate-900 truncate">
                          {row.showName}
                        </p>
                        {row.totalEpisodes !== null ? (
                          <span className="shrink-0 px-2 py-0.5 rounded-full bg-teal-50 border border-teal-100 text-[11px] font-bold text-teal-700">
                            {row.totalEpisodes} eps
                          </span>
                        ) : (
                          <span className="shrink-0 px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-[11px] font-bold text-slate-500">
                            Queued for enrichment
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                  {plan.ready.length > PREVIEW_SAMPLE_LIMIT && (
                    <p className="text-xs font-medium text-slate-500 px-1">
                      +{plan.ready.length - PREVIEW_SAMPLE_LIMIT} more
                    </p>
                  )}
                </div>
              )}

              {plan.skipped.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      Skipped Titles &amp; Reasons ({plan.skipped.length})
                    </h3>
                    <button
                      type="button"
                      onClick={() => handleCopySkipped(plan.skipped)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 text-slate-700 font-bold text-xs rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
                    >
                      {copiedSkipped ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-500" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          Copy skipped list
                        </>
                      )}
                    </button>
                  </div>
                  <div className="max-h-52 overflow-y-auto border border-slate-200 rounded-2xl divide-y divide-slate-100 bg-white">
                    {plan.skipped.map((row, idx) => (
                      <div
                        key={`${row.rowNumber}-${idx}`}
                        className="px-3.5 py-2.5 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-bold text-slate-900 truncate">
                            {row.rawTitle || "(empty)"}
                          </p>
                          <p className="text-[11px] text-slate-400">
                            Row {row.rowNumber}
                          </p>
                        </div>
                        <span
                          className={`shrink-0 px-2 py-0.5 rounded-full border text-[11px] font-bold ${getSkipBadgeClasses(
                            row.reason,
                          )}`}
                        >
                          {row.reason}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          {/* STEP 3: IMPORTING */}
          {step === "importing" && (
            <div className="py-10 space-y-4 text-center">
              <Loader2 className="w-8 h-8 animate-spin text-slate-900 mx-auto" />
              <div>
                <p className="text-base font-bold text-slate-900">
                  Importing {processedCount} / {totalReady}...
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  Saving titles in batches. Please keep this window open.
                </p>
              </div>
              <div className="w-full max-w-sm mx-auto h-2.5 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-slate-900 transition-all duration-200"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
            </div>
          )}

          {/* STEP 4: DONE */}
          {step === "done" && (
            <div className="space-y-5">
              <div className="text-center py-4 space-y-2">
                {error ? (
                  <>
                    <div className="w-14 h-14 mx-auto rounded-full bg-amber-50 border border-amber-200 flex items-center justify-center">
                      <AlertTriangle className="w-7 h-7 text-amber-600" />
                    </div>
                    <h3 className="text-lg font-bold text-amber-900">
                      Import Partially Completed
                    </h3>
                  </>
                ) : (
                  <>
                    <div className="w-14 h-14 mx-auto rounded-full bg-emerald-50 border border-emerald-100 flex items-center justify-center">
                      <CheckCircle2 className="w-7 h-7 text-emerald-600" />
                    </div>
                    <h3 className="text-lg font-bold text-slate-900">
                      Import Complete
                    </h3>
                  </>
                )}
                <p className="text-sm text-slate-600">
                  Imported{" "}
                  <span className="font-bold text-slate-900">
                    {importedCount}
                  </span>{" "}
                  {importedCount === 1 ? "series" : "series"} into your Library
                  {finalSkipped.length > 0
                    ? ` (${finalSkipped.length} skipped)`
                    : ""}
                  .
                </p>
              </div>

              {missingMetadataColumn ? (
                <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <p className="text-xs font-medium text-amber-900 leading-relaxed">
                    Your database is missing the{" "}
                    <code className="font-mono font-bold">
                      metadata_checked_at
                    </code>{" "}
                    column. Titles were saved safely, and you can enable
                    automatic background episode enrichment by running:{" "}
                    <code className="font-mono">
                      ALTER TABLE active_shows ADD COLUMN IF NOT EXISTS
                      metadata_checked_at timestamptz;
                    </code>
                  </p>
                </div>
              ) : (
                <div className="bg-blue-50/80 border border-blue-100 rounded-xl px-4 py-3 flex items-start gap-2.5">
                  <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                  <p className="text-xs font-medium text-blue-900 leading-relaxed">
                    Titles without episode counts are queued and will enrich
                    automatically in the background.
                  </p>
                </div>
              )}

              {finalSkipped.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      Skipped Titles ({finalSkipped.length})
                    </h3>
                    <button
                      type="button"
                      onClick={() => handleCopySkipped(finalSkipped)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 text-slate-700 font-bold text-xs rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
                    >
                      {copiedSkipped ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-500" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          Copy skipped list
                        </>
                      )}
                    </button>
                  </div>
                  <div className="max-h-44 overflow-y-auto border border-slate-200 rounded-2xl divide-y divide-slate-100 bg-white">
                    {finalSkipped.map((row, idx) => (
                      <div
                        key={`${row.rowNumber}-${idx}`}
                        className="px-3.5 py-2.5 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-bold text-slate-900 truncate">
                            {row.rawTitle || "(empty)"}
                          </p>
                          <p className="text-[11px] text-slate-400">
                            Row {row.rowNumber}
                          </p>
                        </div>
                        <span
                          className={`shrink-0 px-2 py-0.5 rounded-full border text-[11px] font-bold ${getSkipBadgeClasses(
                            row.reason,
                          )}`}
                        >
                          {row.reason}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-100 bg-slate-50/50 flex items-center justify-end gap-2.5">
          {step === "input" && (
            <>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2.5 bg-white border border-slate-200 text-slate-700 font-bold text-sm rounded-xl hover:bg-slate-50 transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handlePreview}
                disabled={previewLoading}
                className="px-5 py-2.5 bg-slate-900 text-white font-bold text-sm rounded-xl hover:bg-slate-800 transition-colors disabled:opacity-50 inline-flex items-center gap-2 cursor-pointer"
              >
                {previewLoading && <Loader2 className="w-4 h-4 animate-spin" />}
                Preview Import
              </button>
            </>
          )}

          {step === "preview" && plan && (
            <>
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setStep("input");
                }}
                className="px-4 py-2.5 bg-white border border-slate-200 text-slate-700 font-bold text-sm rounded-xl hover:bg-slate-50 transition-colors inline-flex items-center gap-1.5 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                Back
              </button>
              <button
                type="button"
                onClick={handleConfirmImport}
                disabled={plan.ready.length === 0}
                className="px-5 py-2.5 bg-slate-900 text-white font-bold text-sm rounded-xl hover:bg-slate-800 transition-colors disabled:opacity-40 cursor-pointer"
              >
                Confirm Import ({plan.ready.length} Series)
              </button>
            </>
          )}

          {step === "done" && (
            <button
              type="button"
              onClick={handleDone}
              className="px-6 py-2.5 bg-slate-900 text-white font-bold text-sm rounded-xl hover:bg-slate-800 transition-colors cursor-pointer"
            >
              Done
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
