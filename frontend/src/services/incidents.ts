import { api } from "../lib/api";
import { asArray } from "../lib/array";
import type { Incident } from "../types";

export interface IncidentQuery {
  status?: string;
  kind?: string;
  device?: number | string;
  active?: boolean;
}

export async function listIncidents(query: IncidentQuery = {}): Promise<Incident[]> {
  return asArray<Incident>(await api.get("/incidents/", { page_size: 200, ...query }));
}

export function acknowledgeIncident(id: number, comment = ""): Promise<Incident> {
  return api.post<Incident>(`/incidents/${id}/acknowledge/`, { comment });
}

export function resolveIncident(id: number, comment = ""): Promise<Incident> {
  return api.post<Incident>(`/incidents/${id}/resolve/`, { comment });
}
