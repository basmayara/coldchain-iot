import { asArray } from "./array";
import { request, tokens } from "./client";
import type { Device, Incident, Measurement, Overview, User } from "./types";

export async function login(username: string, password: string): Promise<User> {
  const data = await request<{ access: string; refresh: string; user: User }>("/auth/token/", {
    method: "POST",
    body: { username, password },
    auth: false,
  });
  await tokens.set(data.access, data.refresh);
  return data.user;
}

export const me = () => request<User>("/auth/me/");
export const overview = (hours = 24) => request<Overview>(`/statistics/overview/?hours=${hours}`);
export const devices = async () => asArray<Device>(await request("/devices/?page_size=200"));
export const device = (id: number) => request<Device>(`/devices/${id}/`);
export const measurements = async (id: number, limit = 50) =>
  asArray<Measurement>(await request(`/devices/${id}/measurements/?limit=${limit}`));
export const activeIncidents = async () => asArray<Incident>(await request("/incidents/?active=true&page_size=100"));
export const acknowledge = (id: number) => request<Incident>(`/incidents/${id}/acknowledge/`, { method: "POST", body: {} });
export const setLed = (id: number, state: "on" | "off" | "toggle") =>
  request<{ led_state: boolean; topic: string }>(`/devices/${id}/led/`, { method: "POST", body: { state } });
