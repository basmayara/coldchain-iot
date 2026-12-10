import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";

/**
 * Foreground polling: runs `loader` now, every `seconds` while the app is
 * active, and again whenever the app returns to the foreground.
 */
export function usePolling<T>(loader: () => Promise<T>, seconds: number) {
  const [data, setData] = useState<T | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const saved = useRef(loader);
  saved.current = loader;

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      setData(await saved.current());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    let timer: ReturnType<typeof setInterval> | null = setInterval(() => void refresh(), seconds * 1000);
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void refresh();
        timer ??= setInterval(() => void refresh(), seconds * 1000);
      } else if (timer) {
        clearInterval(timer);
        timer = null;
      }
    });
    return () => {
      if (timer) clearInterval(timer);
      sub.remove();
    };
  }, [refresh, seconds]);

  return { data, error, refreshing, refresh };
}
