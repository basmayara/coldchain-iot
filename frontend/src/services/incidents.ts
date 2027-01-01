import { api } from "../lib/api";
import { asArray } from "../lib/array";
import type { Incident, IncidentEvent, IncidentMessage, Measurement, UserBrief } from "../types";

export interface IncidentQuery {
  status?: string;
  kind?: string;
  device?: number | string;
  active?: boolean;
  search?: string;
  since?: string;
  until?: string;
}

export async function listIncidents(query: IncidentQuery = {}): Promise<Incident[]> {
  return asArray<Incident>(await api.get("/incidents/", { page_size: 200, ...query }));
}

/** "Seen". Writing in the discussion is a separate action. */
export function acknowledgeIncident(id: number): Promise<Incident> {
  return api.post<Incident>(`/incidents/${id}/acknowledge/`);
}

export const getIncident = (id: number | string) => api.get<Incident>(`/incidents/${id}/`);
export const startWork = (id: number) => api.post<Incident>(`/incidents/${id}/start/`);
export const assignIncident = (id: number, user: number) => api.post<Incident>(`/incidents/${id}/assign/`, { user });
export const answerDiagnosis = (id: number, cause: string) => api.post<Incident>(`/incidents/${id}/diagnosis/`, { cause });
export const sendMessage = (id: number, body: string) => api.post<IncidentMessage>(`/incidents/${id}/messages/`, { body });

export async function listAssignees(id: number): Promise<UserBrief[]> {
  return asArray<UserBrief>(await api.get(`/incidents/${id}/assignees/`));
}
export async function listMessages(id: number | string): Promise<IncidentMessage[]> {
  return asArray<IncidentMessage>(await api.get(`/incidents/${id}/messages/`));
}
export async function listEvents(id: number | string): Promise<IncidentEvent[]> {
  return asArray<IncidentEvent>(await api.get(`/incidents/${id}/timeline/`));
}
export async function incidentReadings(id: number | string): Promise<Measurement[]> {
  return asArray<Measurement>(await api.get(`/incidents/${id}/readings/`));
}

export function resolveIncident(id: number, comment = ""): Promise<Incident> {
  return api.post<Incident>(`/incidents/${id}/resolve/`, { comment });
}
