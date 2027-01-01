import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Copy } from "lucide-react";
import agentsDoc from "../../docs/AGENTS.md?raw";

interface AgentsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function AgentsModal({ isOpen, onClose }: AgentsModalProps) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  if (!isOpen) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(agentsDoc);
      setCopied(true);
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => {
        setCopied(false);
        timerRef.current = null;
      }, 2000);
    } catch (err) {
      console.error("Failed to copy AGENTS.md", err);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="AGENTS.md"
        className="bg-gray-900 border border-gray-700 rounded-lg shadow-xl max-w-3xl w-full max-h-[85vh] flex flex-col overflow-hidden"
      >
        <div className="flex items-center justify-between gap-3 px-5 py-3 bg-gray-800 border-b border-gray-700 flex-shrink-0">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-white font-mono truncate">
              AGENTS.md
            </h2>
            <p className="text-xs text-gray-400 truncate">
              gcoordinator-web Python API &amp; scripting guide for AI agents
            </p>
          </div>
          <div className="flex items-center gap-3 flex-shrink-0">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 rounded-md border border-accent bg-accent px-3 py-1 text-xs sm:text-sm font-medium text-gray-950 hover:bg-accent-light transition-colors"
            >
              {copied ? (
                <>
                  <Check className="h-4 w-4" aria-hidden="true" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4" aria-hidden="true" />
                  <span>Copy</span>
                </>
              )}
            </button>
            <button
              type="button"
              aria-label="Close"
              onClick={onClose}
              className="text-gray-400 hover:text-white text-2xl leading-none"
            >
              ×
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-auto p-5 bg-gray-950">
          <pre className="font-mono text-xs sm:text-sm leading-relaxed text-gray-200 whitespace-pre-wrap break-words">
            {agentsDoc}
          </pre>
        </div>
      </div>
    </div>,
    document.body,
  );
}
