import { api } from "../lib/api";
import { asArray } from "../lib/array";

export interface AlertDelays { reminder_minutes: number; supervisor_minutes: number; admin_minutes: number }
export interface AuditEntry { id: number; actor_name: string | null; action: string; target: string; at: string }

export const getAlertDelays = () => api.get<AlertDelays>("/settings/alerts/");
export const saveAlertDelays = (input: AlertDelays) => api.put<AlertDelays>("/settings/alerts/", input);
export const getTelegram = () => api.get<{ configured: boolean; last_attempt_at: string | null }>("/settings/telegram/");
export const testTelegram = () => api.post<{ detail: string }>("/settings/telegram/");
export const changePassword = (current_password: string, new_password: string) =>
  api.post("/auth/change-password/", { current_password, new_password });
export async function listAudit(): Promise<AuditEntry[]> {
  return asArray<AuditEntry>(await api.get("/audit-logs/", { page_size: 50 }));
}
