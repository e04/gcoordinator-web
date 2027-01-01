import { useEffect } from "react";

export function useAutoRun(
  code: string | null,
  lastAttempt: string | null,
  busy: boolean,
  run: (code: string) => void,
) {
  useEffect(() => {
    if (busy || code === null || code === lastAttempt) return;
    const timer = window.setTimeout(
      () => run(code),
      lastAttempt === null ? 0 : 800,
    );
    return () => window.clearTimeout(timer);
  }, [busy, code, lastAttempt, run]);
}
