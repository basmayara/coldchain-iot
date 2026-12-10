import { api } from "../lib/api";
import { asArray } from "../lib/array";
import type { DeviceStats, Overview, TimeseriesPoint } from "../types";

export function getOverview(hours = 24): Promise<Overview> {
  return api.get<Overview>("/statistics/overview/", { hours });
}

export async function getDeviceStats(hours = 24): Promise<DeviceStats[]> {
  return asArray<DeviceStats>(await api.get("/statistics/devices/", { hours }));
}

export async function getTimeseries(hours = 24, device?: number): Promise<TimeseriesPoint[]> {
  return asArray<TimeseriesPoint>(await api.get("/statistics/timeseries/", { hours, device }));
}
