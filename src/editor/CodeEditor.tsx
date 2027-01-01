import Editor from "@monaco-editor/react";
import LoadCodeModal from "./LoadCodeModal";
import { EditorToolbar } from "./EditorToolbar";
import { useCodeFile } from "./useCodeFile";

interface CodeEditorProps {
  code: string;
  onChange: (value: string) => void;
}

function CodeEditor({ code, onChange }: CodeEditorProps) {
  const { open, modalProps } = useCodeFile(onChange);

  return (
    <div className="code-editor-container relative h-full flex flex-col bg-gray-900 overflow-hidden">
      <EditorToolbar code={code} onChange={onChange} onOpen={open} />
      <div className="code-editor-host flex-1 min-h-0">
        <Editor
          height="100%"
          language="python"
          beforeMount={(monaco) => {
            monaco.editor.defineTheme("industrial", {
              base: "vs-dark",
              inherit: true,
              rules: [
                { token: "keyword", foreground: "E6AD75" },
                { token: "string", foreground: "B7C99B" },
                { token: "number", foreground: "86C2CA" },
                { token: "comment", foreground: "949BA1" },
              ],
              colors: {
                "editor.background": "#202224",
                "editor.foreground": "#DADFE2",
                "editorLineNumber.foreground": "#949BA1",
                "editorLineNumber.activeForeground": "#F59E42",
                "editorCursor.foreground": "#F59E42",
                "editor.selectionBackground": "#664B32",
                "editor.lineHighlightBackground": "#292C2F",
                "editor.lineHighlightBorder": "#00000000",
              },
            });
          }}
          theme="industrial"
          value={code}
          onChange={(value) => onChange(value || "")}
          options={{
            fontFamily: '"IBM Plex Mono", monospace',
            fontSize: 14,
            lineHeight: 20,
            minimap: { enabled: false },
            scrollBeyondLastLine: false,
            automaticLayout: true,
            lineNumbers: "on",
            lineNumbersMinChars: 3,
            tabSize: 4,
            insertSpaces: true,
          }}
        />
      </div>

      <LoadCodeModal {...modalProps} />
    </div>
  );
}

export default CodeEditor;
