import { api, apiRequest, tokenStore } from "../lib/api";
import type { LoginResponse, User } from "../types";

export async function login(username: string, password: string): Promise<User> {
  const data = await apiRequest<LoginResponse>("/auth/token/", {
    method: "POST",
    body: { username, password },
    auth: false,
  });
  tokenStore.set(data.access, data.refresh);
  return data.user;
}

export function fetchMe(): Promise<User> {
  return api.get<User>("/auth/me/");
}

export function logout() {
  tokenStore.clear();
}
