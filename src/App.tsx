import { useState, useSyncExternalStore } from "react";
import type { AnalysisMode } from "./gcode/types";
import { getGcodeSnapshot, subscribe } from "./runtime/outputStore";
import GCodeTextViewer from "./viewer/GCodeTextViewer";
import ConsoleOutput from "./components/ConsoleOutput";
import CodeEditor from "./editor/CodeEditor";
import GCode3DViewer from "./viewer/GCode3DViewer";
import DownloadModal from "./components/DownloadModal";
import AboutModal from "./components/AboutModal";
import { usePanelLayout } from "./hooks/usePanelLayout";
import { usePyodideRunner } from "./runtime/usePyodideRunner";
import { useEditorCode } from "./editor/useEditorCode";
import { Download as DownloadIcon } from "lucide-react";
import IconButtonWithTooltip from "./components/IconButtonWithTooltip";

const labels = {
  initializing: "Loading...",
  running: "Running...",
  ready: "Ready",
  pending: "Pending...",
  error: "Error",
  stopped: "Stopped",
};

function App() {
  const { code, changeCode } = useEditorCode();
  const { status, busy, stop, retry, canDownload } = usePyodideRunner(code);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isAboutModalOpen, setIsAboutModalOpen] = useState(false);
  const [plastic, setPlastic] = useState(false);
  const [analysisMode, setAnalysisMode] = useState<AnalysisMode>("overhang");
  const gcode = useSyncExternalStore(subscribe, getGcodeSnapshot);
  const downloadable = canDownload && !!gcode.trim();

  const {
    leftWidth,
    outputHeight,
    consoleHeight,
    containerRef,
    leftPanelRef,
    rightPanelRef,
    handleHorizontalDragStart,
    handleOutputDragStart,
    handleConsoleDragStart,
  } = usePanelLayout();

  return (
    <div className="h-screen bg-gray-900 text-gray-100 flex flex-col overflow-hidden">
      <header className="bg-gray-800 px-2 py-2 flex items-center justify-between gap-2 border-b border-gray-700 flex-shrink-0">
        <div className="flex min-w-0 items-center gap-2 sm:gap-8">
          <h1 className="text-sm sm:text-base font-semibold tracking-tight truncate">
            gcoordinator-web
          </h1>
          <div className="flex items-center gap-2">
            <div
              className={`w-2 h-2 rounded-full transition-colors ${
                status === "error"
                  ? "bg-red-400"
                  : status === "ready"
                    ? "bg-[#87bf99]"
                    : "bg-accent"
              }`}
            />
            <span className="text-xs sm:text-sm font-medium text-gray-300 whitespace-nowrap">
              {labels[status]}
            </span>
            {(busy || status === "error" || status === "stopped") && (
              <button
                type="button"
                className="text-xs underline"
                onClick={busy ? stop : retry}
              >
                {busy ? "Stop" : "Retry"}
              </button>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2 sm:gap-4 flex-shrink-0">
          <a
            href="https://github.com/e04/gcoordinator-web"
            target="_blank"
            rel="noopener noreferrer"
            className="text-gray-400 hover:text-white transition-colors"
            title="View on GitHub"
          >
            <svg
              className="w-5 h-5 sm:w-6 sm:h-6"
              fill="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                fillRule="evenodd"
                d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.531 1.032 1.531 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
                clipRule="evenodd"
              />
            </svg>
          </a>
          <button
            type="button"
            onClick={() => setIsAboutModalOpen(true)}
            className="px-2 sm:px-3 py-1 text-xs sm:text-sm rounded-md hover:bg-gray-700 text-gray-300 hover:text-white transition-colors"
          >
            About
          </button>
        </div>
      </header>

      <div ref={containerRef} className="app-main-panels flex-1 flex min-h-0">
        <div
          ref={leftPanelRef}
          style={{ width: `${leftWidth}%` }}
          className="app-left-panel flex flex-col min-h-0"
        >
          <div className="flex-1 min-h-0">
            <CodeEditor code={code ?? ""} onChange={changeCode} />
          </div>
          <div
            onMouseDown={handleConsoleDragStart}
            className="app-console-resize-handle h-1 resize-handle cursor-row-resize transition-colors flex-shrink-0"
          />
          <div
            style={{ height: `${consoleHeight}px` }}
            className="app-console-output bg-gray-950 overflow-auto py-1 px-2 flex-shrink-0"
          >
            <ConsoleOutput />
          </div>
        </div>

        <div
          onMouseDown={handleHorizontalDragStart}
          className="app-horizontal-resize-handle w-1 resize-handle cursor-col-resize transition-colors flex-shrink-0"
        />

        <div
          ref={rightPanelRef}
          style={{ width: `${100 - leftWidth}%` }}
          className="app-right-panel relative bg-gray-950 min-h-0 overflow-hidden"
        >
          <div className="flex items-center gap-2 px-2 py-1 bg-gray-800 border-b border-gray-700">
            <div role="group" aria-label="Preview mode" className="flex rounded-md bg-gray-950 p-0.5 text-xs">
              {[false, true].map((isPlastic) => (
                <button
                  key={String(isPlastic)}
                  type="button"
                  aria-pressed={plastic === isPlastic}
                  onClick={() => setPlastic(isPlastic)}
                  className="rounded px-2 py-1 text-gray-300 hover:text-white font-medium aria-pressed:bg-gray-700 aria-pressed:text-accent"
                >
                  {isPlastic ? "Realistic" : "Toolpath"}
                </button>
              ))}
            </div>
            <select
              aria-label="Analysis mode"
              value={analysisMode}
              onChange={(e) => setAnalysisMode(e.target.value as AnalysisMode)}
              className="rounded-md bg-gray-950 border border-gray-700 px-2 py-1 text-xs font-medium text-gray-200 hover:border-gray-600 focus:outline-none focus:border-accent cursor-pointer"
            >
              <option value="none">Analysis: Off</option>
              <option value="overhang">Analyze overhang</option>
              <option value="collision">Analyze collision</option>
              <option value="flow">Analyze flow rate</option>
              <option value="cooling">Analyze cooling</option>
            </select>
            <div className="flex gap-2 ml-auto">
              <IconButtonWithTooltip tooltip="Download gcode">
                <button
                  type="button"
                  disabled={!downloadable}
                  onClick={() => setIsModalOpen(true)}
                  aria-label="Download G-code"
                  className="tool-button text-accent enabled:hover:bg-accent enabled:hover:text-gray-950 disabled:cursor-not-allowed"
                >
                  <DownloadIcon className="h-4 w-4" aria-hidden="true" />
                </button>
              </IconButtonWithTooltip>
            </div>
          </div>
          {busy && (
            <div className="absolute top-9 left-0 right-0 h-1 z-30 overflow-hidden bg-gray-700">
              <div className="h-full w-1/3 bg-accent animate-[loading-bar_1s_ease-in-out_infinite]" />
            </div>
          )}
          <GCode3DViewer plastic={plastic} analysisMode={analysisMode} />
          <div
            style={{ height: `${outputHeight - 40}px` }}
            className="app-output-overlay absolute px-0 py-0 top-10 left-0 right-0 bg-gray-900/90 overflow-auto p-4 z-10"
          >
            <GCodeTextViewer />
          </div>
          <div
            onMouseDown={handleOutputDragStart}
            style={{ top: `${outputHeight}px` }}
            className="app-output-resize-handle absolute left-0 right-0 h-1 resize-handle cursor-row-resize transition-colors z-20"
          />
          <DownloadModal
            isOpen={isModalOpen && downloadable}
            onClose={() => setIsModalOpen(false)}
            gcode={gcode}
          />
        </div>
      </div>
      <AboutModal
        isOpen={isAboutModalOpen}
        onClose={() => setIsAboutModalOpen(false)}
      />
    </div>
  );
}

export default App;
