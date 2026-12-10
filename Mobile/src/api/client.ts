import AsyncStorage from "@react-native-async-storage/async-storage";
import { getApiUrl } from "./config";

const ACCESS = "coldchain.access";
const REFRESH = "coldchain.refresh";

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export const tokens = {
  access: () => AsyncStorage.getItem(ACCESS),
  refresh: () => AsyncStorage.getItem(REFRESH),
  async set(access: string, refresh?: string) {
    await AsyncStorage.setItem(ACCESS, access);
    if (refresh) await AsyncStorage.setItem(REFRESH, refresh);
  },
  async clear() {
    await AsyncStorage.multiRemove([ACCESS, REFRESH]);
  },
};

let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(handler: (() => void) | null) {
  onUnauthorized = handler;
}

async function tryRefresh(base: string): Promise<boolean> {
  const refresh = await tokens.refresh();
  if (!refresh) return false;
  try {
    const res = await fetch(`${base}/auth/token/refresh/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh }),
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { access?: string; refresh?: string };
    if (!data.access) return false;
    await tokens.set(data.access, data.refresh);
    return true;
  } catch {
    return false;
  }
}

async function withTimeout(promise: Promise<Response>, ms = 15000): Promise<Response> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ApiError(0, "Request timed out")), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export async function request<T>(
  path: string,
  options: { method?: string; body?: unknown; auth?: boolean } = {},
  retry = true,
): Promise<T> {
  const base = await getApiUrl();
  const { method = "GET", body, auth = true } = options;
  const headers: Record<string, string> = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const access = auth ? await tokens.access() : null;
  if (access) headers.Authorization = `Bearer ${access}`;

  let res: Response;
  try {
    res = await withTimeout(
      fetch(`${base}${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined }),
    );
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(0, "Cannot reach the server");
  }

  if (res.status === 401 && auth && retry && (await tryRefresh(base))) {
    return request<T>(path, options, false);
  }

  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    if (res.status === 401 && auth) {
      await tokens.clear();
      onUnauthorized?.();
    }
    const detail = data && typeof data === "object" && "detail" in data ? String((data as { detail: unknown }).detail) : `HTTP ${res.status}`;
    throw new ApiError(res.status, detail);
  }
  return data as T;
}
