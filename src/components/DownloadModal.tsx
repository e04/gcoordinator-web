import { useMemo, useState, useSyncExternalStore } from "react";
import {
  assembleGCode,
  generatePrimeLine,
  generateProfile,
  prepareCustomExport,
  printers,
  profileError,
  readJob,
  type ExportOptions,
} from "../gcode/printerProfiles";
import { useLocalStorageState } from "../hooks/useLocalStorageState";
import {
  getBedSizeSnapshot,
  getPrintSettingsSnapshot,
  subscribe,
} from "../runtime/outputStore";
import { downloadTextFile } from "../utils/downloadTextFile";

interface DownloadModalProps {
  isOpen: boolean;
  onClose: () => void;
  gcode: string;
}

const field =
  "w-full rounded-md border border-gray-600 bg-gray-800 px-2 py-1.5 text-sm text-gray-100 focus:outline-none focus:ring-1 focus:ring-accent";
const label = "block space-y-1 text-xs text-gray-300";

const parseBool = (value: string) => value === "true";

export default function DownloadModal({
  isOpen,
  onClose,
  gcode,
}: DownloadModalProps) {
  const [filename, setFilename] = useState(
    () => `gcoordinator-web-${new Date().toISOString().replace(/:/g, "-")}`,
  );
  const [id, setId] = useLocalStorageState("gcoordinator-printer", "custom");
  const [primeLine, setPrimeLine] = useLocalStorageState(
    "gcoordinator-prime-line",
    true,
    parseBool,
    String,
  );
  const [antiStringing, setAntiStringing] = useLocalStorageState(
    "gcoordinator-anti-stringing",
    true,
    parseBool,
    String,
  );
  const bedSize = useSyncExternalStore(subscribe, getBedSizeSnapshot);
  const printSettings = useSyncExternalStore(
    subscribe,
    getPrintSettingsSnapshot,
  );

  const printer = printers.find((p) => p.id === id);
  const job = useMemo(
    () => (isOpen ? readJob(gcode) : null),
    [gcode, isOpen],
  );

  const exportOptions: ExportOptions = useMemo(
    () => ({
      primeLine,
      antiStringing,
      printSettings,
      bedSize,
    }),
    [primeLine, antiStringing, printSettings, bedSize],
  );

  const customPrimeSkipped = useMemo(() => {
    if (!isOpen || printer || !job || !primeLine) return false;
    return (
      generatePrimeLine(job, {
        bed: [bedSize?.x ?? 200, bedSize?.y ?? 200],
        maxZ: bedSize?.z,
        printSettings,
        includeFanRestore: true,
      }) === null
    );
  }, [isOpen, printer, job, primeLine, bedSize, printSettings]);

  if (!isOpen) return null;
  const error = printer && profileError(printer, job);
  const preset =
    printer && job && !error
      ? generateProfile(printer, job, exportOptions)
      : null;
  const primeSkipped = preset ? preset.primeSkipped : customPrimeSkipped;

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Download G-code"
        className="max-h-full w-full max-w-2xl space-y-4 overflow-y-auto rounded-md border border-gray-700 bg-gray-900 p-4 shadow-xl"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-gray-100">
            Download G-code
          </h2>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="text-2xl leading-none text-gray-400 hover:text-white"
          >
            ×
          </button>
        </div>
        <label className={label}>
          <span>Filename</span>
          <input
            value={filename}
            onChange={(e) => setFilename(e.target.value)}
            placeholder="Enter filename..."
            className={field + " font-mono"}
          />
        </label>
        <label className={label}>
          <span>Printer</span>
          <select
            value={printer?.id ?? "custom"}
            onChange={(e) => setId(e.target.value)}
            className={field}
          >
            <option value="custom">Custom (manual)</option>
            {printers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-gray-200">
            <label className="flex items-center gap-1.5 cursor-pointer select-none has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50">
              <input
                type="checkbox"
                checked={primeLine}
                disabled={!job}
                onChange={(e) => setPrimeLine(e.target.checked)}
                className="accent-accent rounded cursor-pointer disabled:cursor-not-allowed"
              />
              <span>Prime line (start)</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer select-none has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50">
              <input
                type="checkbox"
                checked={antiStringing}
                disabled={!job}
                onChange={(e) => setAntiStringing(e.target.checked)}
                className="accent-accent rounded cursor-pointer disabled:cursor-not-allowed"
              />
              <span>Anti-stringing wipe &amp; retract (end)</span>
            </label>
          </div>
          {!printer && !job && (
            <p className="text-xs text-gray-400">
              Prime line and anti-stringing require standard Cartesian G-code.
            </p>
          )}
          {!printer && job && (primeLine || antiStringing) && (
            <p className="text-xs text-gray-400">
              Prime line runs after the Python heating header; anti-stringing
              runs right before End G-code.
            </p>
          )}
          {!error && primeSkipped && (
            <p className="text-xs text-amber-300">
              Skipped prime line: no clearance along bed edges.
            </p>
          )}
        </div>
        {printer && job && (
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-300">
            <span>Python settings</span>
            <span>
              Nozzle <strong>{job.nozzle} °C</strong>
            </span>
            <span>
              Bed <strong>{job.bed} °C</strong>
            </span>
            <span>{printer.size.join(" × ")} mm</span>
          </div>
        )}
        {error ? (
          <p role="alert" className="text-sm text-amber-300">
            {error}
          </p>
        ) : (
          printer && (
            <p className="text-xs leading-5 text-amber-200">
              Experimental preset. Check commands, nozzle size and bed clearance
              before printing.{" "}
              {!primeLine && "Load and prime filament first. "}
              {printer.family === "bambu" &&
                "Requires an existing bed mesh and a clean nozzle. No AMS, wiping or auto-calibration. "}
              {printer.family === "ender" && "Level the bed manually. "}
              {printer.family === "mk4" && "Clean the nozzle before probing. "}
            </p>
          )
        )}
        <ExportEditor
          key={`${id}:${primeLine}:${antiStringing}`}
          preset={preset}
          disabled={!!error}
          body={preset && job ? job.body : gcode}
          job={job}
          exportOptions={exportOptions}
          filename={filename}
          onClose={onClose}
        />
      </div>
    </div>
  );
}

interface ExportEditorProps {
  preset: { start: string; end: string } | null;
  disabled: boolean;
  body: string;
  job: ReturnType<typeof readJob>;
  exportOptions: ExportOptions;
  filename: string;
  onClose: () => void;
}

function ExportEditor({
  preset,
  disabled,
  body,
  job,
  exportOptions,
  filename,
  onClose,
}: ExportEditorProps) {
  const [customStart, setCustomStart] = useLocalStorageState(
    "gcoordinator-start-gcode",
    "",
  );
  const [customEnd, setCustomEnd] = useLocalStorageState(
    "gcoordinator-end-gcode",
    "",
  );
  const [draft, setDraft] = useState(preset);
  const { start, end } = draft ?? { start: customStart, end: customEnd };

  function download() {
    if (disabled) return;
    const name = filename.endsWith(".gcode") ? filename : filename + ".gcode";
    const content = preset
      ? assembleGCode(start, body, end)
      : prepareCustomExport(start, body, end, job, exportOptions).content;
    downloadTextFile(name, content);
    onClose();
  }

  return (
    <>
      {!disabled && (
        <>
          {preset && (
            <div className="flex justify-between text-xs text-gray-400">
              <span>Edits apply to this download only.</span>
              <button
                type="button"
                className="text-accent hover:underline"
                onClick={() => setDraft(preset)}
              >
                Reset preset
              </button>
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={label}>
              <span>Start G-code</span>
              <textarea
                className={field + " h-52 font-mono text-xs"}
                value={start}
                onChange={(e) =>
                  draft
                    ? setDraft({ ...draft, start: e.target.value })
                    : setCustomStart(e.target.value)
                }
                placeholder="Prepend before Python output..."
              />
            </label>
            <label className={label}>
              <span>End G-code</span>
              <textarea
                className={field + " h-52 font-mono text-xs"}
                value={end}
                onChange={(e) =>
                  draft
                    ? setDraft({ ...draft, end: e.target.value })
                    : setCustomEnd(e.target.value)
                }
                placeholder="Append after Python output..."
              />
            </label>
          </div>
        </>
      )}
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          className="rounded-md border border-gray-600 bg-gray-800 px-3 py-1 text-sm text-gray-200 hover:bg-gray-700"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={download}
          disabled={disabled || !filename.trim()}
          className="rounded-md border border-accent bg-accent px-3 py-1 text-sm font-medium text-gray-950 hover:bg-accent-light disabled:opacity-40"
        >
          Download
        </button>
      </div>
    </>
  );
}
