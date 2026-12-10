import { api } from "../lib/api";
import { asArray } from "../lib/array";
import type { Assignment, Device, DeviceInput, Measurement } from "../types";

export async function listDevices(): Promise<Device[]> {
  return asArray<Device>(await api.get("/devices/", { page_size: 500 }));
}

export function getDevice(id: number | string): Promise<Device> {
  return api.get<Device>(`/devices/${id}/`);
}

export function createDevice(input: DeviceInput): Promise<Device> {
  return api.post<Device>("/devices/", input);
}

export function updateDevice(id: number, input: Partial<DeviceInput>): Promise<Device> {
  return api.patch<Device>(`/devices/${id}/`, input);
}

export function updateThresholds(
  id: number,
  input: Pick<DeviceInput, "temp_min" | "temp_max" | "humidity_min" | "humidity_max">,
): Promise<Device> {
  return api.patch<Device>(`/devices/${id}/thresholds/`, input);
}

export function deleteDevice(id: number) {
  return api.delete(`/devices/${id}/`);
}

export interface LedResult {
  topic: string;
  payload: Record<string, unknown>;
  led_state: boolean;
}

export function sendLedCommand(id: number, state: "on" | "off" | "toggle"): Promise<LedResult> {
  return api.post<LedResult>(`/devices/${id}/led/`, { state });
}

export async function deviceMeasurements(id: number, limit = 200): Promise<Measurement[]> {
  return asArray<Measurement>(await api.get(`/devices/${id}/measurements/`, { limit }));
}

export async function listAssignments(): Promise<Assignment[]> {
  return asArray<Assignment>(await api.get("/assignments/", { page_size: 500 }));
}

export function createAssignment(device: number, user: number, role: "worker" | "supervisor") {
  return api.post<Assignment>("/assignments/", { device, user, role });
}

export function deleteAssignment(id: number) {
  return api.delete(`/assignments/${id}/`);
}
