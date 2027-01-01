import { useState } from "react";
import { downloadTextFile } from "../utils/downloadTextFile";
import {
  Bot,
  ClipboardPaste,
  Copy,
  Download,
  FolderOpen,
  CodeXml,
} from "lucide-react";
import { formatPythonWithRuff } from "./ruffFormatter";
import IconButtonWithTooltip from "../components/IconButtonWithTooltip";
import AgentsModal from "../components/AgentsModal";

interface ToolbarProps {
  code: string;
  onChange: (value: string) => void;
  onOpen: () => void;
}

export function EditorToolbar({ code, onChange, onOpen }: ToolbarProps) {
  const [isFormatting, setIsFormatting] = useState(false);
  const [isAgentsModalOpen, setIsAgentsModalOpen] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
    } catch (err) {
      console.error("Failed to copy code", err);
    }
  };

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      onChange(text);
    } catch (err) {
      console.error("Failed to paste code", err);
    }
  };

  const handleDownload = () => {
    const timestamp = new Date().toISOString().replace(/:/g, "-");
    downloadTextFile(`gcoordinator-web-${timestamp}.py`, code);
  };

  const handleFormat = async () => {
    if (isFormatting) {
      return;
    }

    setIsFormatting(true);
    try {
      const formatted = await formatPythonWithRuff(code);
      if (formatted !== code) {
        onChange(formatted);
      }
    } catch (err) {
      console.error("Failed to format code with Ruff", err);
    } finally {
      setIsFormatting(false);
    }
  };

  return (
    <div className="flex items-center gap-2 px-2 py-1 bg-gray-800 border-b border-gray-700">
      <IconButtonWithTooltip tooltip="Load code">
        <button
          type="button"
          onClick={onOpen}
          aria-label="Load code"
          className="tool-button"
        >
          <FolderOpen className="h-4 w-4" aria-hidden="true" />
        </button>
      </IconButtonWithTooltip>
      <IconButtonWithTooltip tooltip="Save code">
        <button
          type="button"
          onClick={handleDownload}
          aria-label="Save code"
          className="tool-button"
        >
          <Download className="h-4 w-4" aria-hidden="true" />
        </button>
      </IconButtonWithTooltip>
      <div className="flex items-center gap-2 ml-auto">
        <IconButtonWithTooltip tooltip="AGENTS.md for AI agents">
          <button
            type="button"
            onClick={() => setIsAgentsModalOpen(true)}
            aria-label="AGENTS.md"
            className="tool-button gap-1 px-2 text-xs font-mono whitespace-nowrap"
          >
            <Bot className="h-4 w-4" aria-hidden="true" />
            <span>AGENTS.md</span>
          </button>
        </IconButtonWithTooltip>
        <IconButtonWithTooltip
          tooltip={isFormatting ? "Formatting code..." : "Format code"}
        >
          <button
            type="button"
            onClick={handleFormat}
            disabled={isFormatting}
            aria-label={isFormatting ? "Formatting code..." : "Format code"}
            className="tool-button disabled:cursor-wait"
          >
            <CodeXml className="h-4 w-4" aria-hidden="true" />
          </button>
        </IconButtonWithTooltip>
        <IconButtonWithTooltip tooltip="Copy code">
          <button
            type="button"
            onClick={handleCopy}
            aria-label="Copy code"
            className="tool-button"
          >
            <Copy className="h-4 w-4" aria-hidden="true" />
          </button>
        </IconButtonWithTooltip>
        <IconButtonWithTooltip tooltip="Paste code">
          <button
            type="button"
            onClick={handlePaste}
            aria-label="Paste code"
            className="tool-button"
          >
            <ClipboardPaste className="h-4 w-4" aria-hidden="true" />
          </button>
        </IconButtonWithTooltip>
      </div>
      <AgentsModal
        isOpen={isAgentsModalOpen}
        onClose={() => setIsAgentsModalOpen(false)}
      />
    </div>
  );
}
