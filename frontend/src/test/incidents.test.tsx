import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../features/auth/AuthContext";
import IncidentDetailPage from "../features/incidents/IncidentDetailPage";
import NotificationsPage from "../features/notifications/NotificationsPage";
import { tokenStore } from "../lib/api";

const WORKER = { id: 2, username: "worker1", role: "worker", first_name: "", last_name: "" };
const INCIDENT = {
  id: 7, reference: "INC-00007", device: 1, device_name: "Cold room A", kind: "temp_high", status: "open", severity: "critical",
  message: "Temperature 11.0°C above max 8.0°C", threshold: 8, first_value: 9, peak_value: 11, last_value: 10,
  opened_at: "2027-01-01T10:00:00Z", acknowledged_at: null, acknowledged_by: null, resolved_at: null, resolved_by: null,
  auto_resolved: false, comment: "", duration_minutes: 5, assigned_to: null, work_started_at: null, products_at_risk: false,
  diagnosis: {
    cause: "door_open", cause_label: "Door left open", confidence: 0.91, explanation: "In the last 5 min, temperature rose 4.0 °C.",
    action: "Close the door.", alternatives: [], feedback_cause: "", feedback_label: "", feedback_by: null, feedback_at: null,
  },
};
const calls: { url: string; method: string; body: unknown }[] = [];

beforeEach(() => {
  calls.length = 0;
  tokenStore.set("token", "refresh");
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (method !== "GET") calls.push({ url, method, body: JSON.parse(String(init?.body ?? "{}")) });
    const body = url.includes("/auth/me/") ? WORKER
      : /\/messages\/|\/timeline\/|\/readings\//.test(url) ? (url.includes("messages") ? [{ id: 1, author: WORKER, body: "On my way", created_at: "2027-01-01T10:01:00Z" }] : [])
      : url.includes("/notifications/") ? { count: 1, results: [{ id: 3, incident: 7, level: "critical", title: "INC-00007: too hot", body: "", created_at: "2027-01-01T10:00:00Z", read_at: null }] }
      : INCIDENT;
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  });
});

const show = (path: string) =>
  render(
    <AuthProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/incidents/:id" element={<IncidentDetailPage />} />
          <Route path="/notifications" element={<NotificationsPage />} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  );

describe("IncidentDetailPage", () => {
  it("shows the AI diagnosis and sends a correction", async () => {
    show("/incidents/7");
    expect(await screen.findByText("Door left open")).toBeInTheDocument();
    expect(screen.getByText(/91% likely/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "No, another cause" }));
    await userEvent.selectOptions(screen.getByLabelText("Real cause"), "warm_load");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls).toEqual([{ url: "/api/v1/incidents/7/diagnosis/", method: "POST", body: { cause: "warm_load" } }]));
  });

  it("keeps 'seen' and messages as separate actions", async () => {
    show("/incidents/7");
    expect(await screen.findByText("On my way")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Message"), "Door closed");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(calls.at(-1)).toMatchObject({ url: "/api/v1/incidents/7/messages/", body: { body: "Door closed" } }));
    await userEvent.click(screen.getByRole("button", { name: "Mark as seen" }));
    await waitFor(() => expect(calls.at(-1)).toMatchObject({ url: "/api/v1/incidents/7/acknowledge/", body: {} }));
    expect(screen.queryByRole("button", { name: "Resolve incident" })).not.toBeInTheDocument();
  });
});

describe("NotificationsPage", () => {
  it("marks an alert as read", async () => {
    show("/notifications");
    expect(await screen.findByText("INC-00007: too hot")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Mark as read" }));
    await waitFor(() => expect(calls.at(-1)?.url).toBe("/api/v1/notifications/3/read/"));
  });
});
