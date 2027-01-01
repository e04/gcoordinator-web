import { useState, useCallback, useRef, useEffect } from "react";
import { PyodideClient } from "./pyodideClient";
import { clearOutput, setRunResult } from "./outputStore";
import { useAutoRun } from "./useAutoRun";

type Status = "initializing" | "running" | "ready" | "error" | "stopped";

export function usePyodideRunner(code: string | null) {
  const [client] = useState(() => new PyodideClient());
  const [status, setStatus] = useState<Status>("ready");
  const [lastAttempt, setLastAttempt] = useState<string | null>(null);
  const generation = useRef(0);
  const busy = status === "initializing" || status === "running";

  const cancel = useCallback(() => {
    generation.current++;
    client.stop();
  }, [client]);
  useEffect(() => cancel, [cancel]);

  const run = useCallback(
    async (source: string) => {
      const id = ++generation.current;
      setLastAttempt(source);
      setStatus("initializing");
      clearOutput();
      try {
        const result = await client.run(source, () => setStatus("running"));
        if (generation.current !== id) return;
        setRunResult(result);
        setStatus("ready");
      } catch (error) {
        if (generation.current !== id) return;
        clearOutput(error instanceof Error ? error.message : String(error));
        setStatus("error");
      }
    },
    [client],
  );

  useAutoRun(code, lastAttempt, busy, run);

  function stop() {
    cancel();
    setLastAttempt(code);
    setStatus("stopped");
    clearOutput();
  }

  const current = code !== null && code === lastAttempt;
  return {
    status: busy || current ? status : "pending",
    busy,
    canDownload: current && status === "ready",
    stop,
    retry: () => {
      if (!busy && code !== null) void run(code);
    },
  } as const;
}
