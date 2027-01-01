import { api } from "../lib/api";
import { asArray } from "../lib/array";
import type { AppNotification } from "../types";

export async function listNotifications(unreadOnly: boolean): Promise<AppNotification[]> {
  return asArray<AppNotification>(await api.get("/notifications/", { page_size: 100, unread: unreadOnly || undefined }));
}
export async function unreadCount(): Promise<number> {
  return (await api.get<{ count?: number }>("/notifications/unread/"))?.count ?? 0;
}
export const markRead = (id: number) => api.post(`/notifications/${id}/read/`);
export const markAllRead = () => api.post("/notifications/read-all/");
