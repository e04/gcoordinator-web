import { useState } from "react";
import { DEFAULT_EXAMPLE, loadExampleCode } from "./examples";
import type { ExampleKey } from "./examples";

export function useCodeFile(onChange: (value: string) => void) {
  const [selectedExample, setSelectedExample] =
    useState<ExampleKey>(DEFAULT_EXAMPLE);
  const [isLoadModalOpen, setIsLoadModalOpen] = useState(false);
  const [isDragActive, setIsDragActive] = useState(false);
  const handleExampleChange = async (
    e: React.ChangeEvent<HTMLSelectElement>,
  ) => {
    const selectedExample = e.target.value as ExampleKey;
    setSelectedExample(selectedExample);
    try {
      const exampleCode = await loadExampleCode(selectedExample);
      onChange(exampleCode);
      setIsLoadModalOpen(false);
    } catch (err) {
      console.error("Failed to load example", err);
    }
  };

  const handleFileLoad = async (file: File) => {
    try {
      const text = await file.text();
      onChange(text);
      setIsLoadModalOpen(false);
    } catch (err) {
      console.error("Failed to import file", err);
    }
  };

  const handleFileInputChange = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await handleFileLoad(file);
    e.target.value = "";
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    await handleFileLoad(file);
  };

  return {
    open: () => setIsLoadModalOpen(true),
    modalProps: {
      isOpen: isLoadModalOpen,
      selectedExample,
      isDragActive,
      onClose: () => setIsLoadModalOpen(false),
      onExampleChange: handleExampleChange,
      onDragOver: (e: React.DragEvent<HTMLDivElement>) => {
        e.preventDefault();
        setIsDragActive(true);
      },
      onDragLeave: () => setIsDragActive(false),
      onDrop: handleDrop,
      onFileInputChange: handleFileInputChange,
    },
  };
}
