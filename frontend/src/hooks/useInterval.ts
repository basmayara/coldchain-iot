import { useEffect, useRef } from "react";

/** Calls `callback` every `seconds` while the tab is visible. */
export function useInterval(callback: () => void, seconds: number | null) {
  const saved = useRef(callback);
  useEffect(() => {
    saved.current = callback;
  }, [callback]);

  useEffect(() => {
    if (!seconds || seconds <= 0) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") saved.current();
    }, seconds * 1000);
    return () => window.clearInterval(id);
  }, [seconds]);
}

export const REFRESH_SECONDS = Number(import.meta.env.VITE_REFRESH_SECONDS ?? 30) || 30;
