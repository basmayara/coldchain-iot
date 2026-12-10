import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { setUnauthorizedHandler, tokens } from "../api/client";
import * as api from "../api/endpoints";
import type { User } from "../api/types";
import { readCache, writeCache, clearCache } from "../services/cache";
import { registerBackgroundRefresh, unregisterBackgroundRefresh } from "../services/backgroundTask";
import { ensureNotificationPermission } from "../services/notifications";

interface AuthValue {
  user: User | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthValue | null>(null);

async function afterLogin() {
  try {
    await ensureNotificationPermission();
    await registerBackgroundRefresh();
  } catch {
    // notifications/background refresh are best effort (e.g. Expo Go limitations)
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setUnauthorizedHandler(() => setUser(null));
    (async () => {
      if (!(await tokens.access())) return;
      try {
        const current = await api.me();
        await writeCache("me", current);
        setUser(current);
        void afterLogin();
      } catch (err) {
        // Offline at start-up: keep the session using the cached profile.
        const cachedUser = await readCache<User>("me");
        if (cachedUser && (await tokens.access())) setUser(cachedUser.data);
      }
    })().finally(() => setLoading(false));
    return () => setUnauthorizedHandler(null);
  }, []);

  const login = useCallback(async (username: string, password: string) => {
    const current = await api.login(username, password);
    await writeCache("me", current);
    setUser(current);
    void afterLogin();
  }, []);

  const logout = useCallback(async () => {
    await tokens.clear();
    await clearCache();
    await unregisterBackgroundRefresh().catch(() => undefined);
    setUser(null);
  }, []);

  const value = useMemo(() => ({ user, loading, login, logout }), [user, loading, login, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
