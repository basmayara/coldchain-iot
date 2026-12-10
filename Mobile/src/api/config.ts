import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";

const API_URL_KEY = "coldchain.apiUrl";

/** Priority: value saved in Settings > EXPO_PUBLIC_API_URL > app.json "extra.apiUrl". */
export function defaultApiUrl(): string {
  const fromEnv = process.env.EXPO_PUBLIC_API_URL;
  const extra = (Constants.expoConfig?.extra ?? {}) as { apiUrl?: string };
  return (fromEnv || extra.apiUrl || "http://localhost:8000/api/v1").replace(/\/+$/, "");
}

let cachedUrl: string | null = null;

export async function getApiUrl(): Promise<string> {
  if (cachedUrl) return cachedUrl;
  const saved = await AsyncStorage.getItem(API_URL_KEY);
  cachedUrl = (saved || defaultApiUrl()).replace(/\/+$/, "");
  return cachedUrl;
}

export async function setApiUrl(url: string): Promise<void> {
  const clean = url.trim().replace(/\/+$/, "");
  cachedUrl = clean || defaultApiUrl();
  if (clean) await AsyncStorage.setItem(API_URL_KEY, clean);
  else await AsyncStorage.removeItem(API_URL_KEY);
}

export function pollIntervalSeconds(): number {
  const extra = (Constants.expoConfig?.extra ?? {}) as { pollIntervalSeconds?: number };
  return Number(process.env.EXPO_PUBLIC_POLL_SECONDS) || extra.pollIntervalSeconds || 30;
}
