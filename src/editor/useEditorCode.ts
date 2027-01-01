import { useState, useEffect, useCallback } from "react";
import { DEFAULT_EXAMPLE, loadExampleCode } from "./examples";

const CODE_STORAGE_KEY = "savedEditorCode";

export function useEditorCode() {
  const [code, setCode] = useState<string | null>(() => {
    try {
      return localStorage.getItem(CODE_STORAGE_KEY);
    } catch {
      return null;
    }
  });

  useEffect(() => {
    if (code !== null) return;
    let cancelled = false;
    loadExampleCode(DEFAULT_EXAMPLE)
      .catch((error) => {
        console.error("Failed to load initial example", error);
        return "";
      })
      .then((example) => {
        if (!cancelled) setCode((current) => current ?? example);
      });
    return () => {
      cancelled = true;
    };
  }, [code]);

  const changeCode = useCallback((source: string) => {
    setCode(source);
    try {
      localStorage.setItem(CODE_STORAGE_KEY, source);
    } catch (error) {
      console.error("Failed to save editor code", error);
    }
  }, []);
  return { code, changeCode };
}
