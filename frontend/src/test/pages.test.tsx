import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../features/auth/AuthContext";
import LoginPage from "../features/auth/LoginPage";
import DashboardPage from "../features/dashboard/DashboardPage";
import DevicesPage from "../features/devices/DevicesPage";
import { tokenStore } from "../lib/api";

const ME = { id: 1, username: "admin", role: "admin", first_name: "", last_name: "", email: "", is_active: true, phone: "" };

type Routes = Record<string, unknown>;

function mockApi(routes: Routes) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    const key = Object.keys(routes).find((path) => url.includes(path));
    if (!key) return new Response(JSON.stringify({ detail: "not found" }), { status: 404 });
    return new Response(JSON.stringify(routes[key]), { status: 200, headers: { "Content-Type": "application/json" } });
  });
}

function renderAt(path: string, element: React.ReactNode) {
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/" element={element} />
          <Route path="/devices" element={element} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
}

describe("LoginPage", () => {
  it("logs in and stores tokens", async () => {
    mockApi({ "/auth/token/": { access: "a", refresh: "r", user: ME } });
    renderAt("/login", <div>home</div>);
    await userEvent.type(screen.getByLabelText("Username"), "admin");
    await userEvent.type(screen.getByLabelText("Password"), "secret");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(screen.getByText("home")).toBeInTheDocument());
    expect(tokenStore.access).toBe("a");
  });

  it("shows the server error on bad credentials", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ detail: "No active account found with the given credentials" }), { status: 401 }),
    );
    renderAt("/login", <div>home</div>);
    await userEvent.type(screen.getByLabelText("Username"), "admin");
    await userEvent.type(screen.getByLabelText("Password"), "wrong");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("No active account");
  });
});

describe("DashboardPage", () => {
  it("renders KPIs and paginated incidents", async () => {
    tokenStore.set("token", "refresh");
    mockApi({
      "/auth/me/": ME,
      "/statistics/overview/": {
        window_hours: 24,
        devices: { total: 3, active: 3, online: 2, offline: 1, unknown: 0 },
        measurements: { count: 100, in_range: 95, compliance_rate: 95 },
        temperature: { avg: 4.5, min: 2.1, max: 9.3 },
        humidity: { avg: 55, min: 40, max: 70 },
        incidents: { open: 1, acknowledged: 0, resolved_in_window: 2, opened_in_window: 3, active_by_kind: {}, mttr_minutes: 12 },
      },
      "/statistics/devices/": [
        { device_id: 1, uid: "dev-1", name: "Cold room A", connectivity_status: "online", last_seen_at: null,
          latest: { temperature: 4.2, humidity: 50, recorded_at: "2026-01-01T00:00:00Z" }, count: 10,
          temperature: { avg: 4.1, min: 3, max: 5 }, humidity_avg: 50, compliance_rate: 100, active_incidents: 1 },
      ],
      "/statistics/timeseries/": [],
      "/incidents/": { count: 1, next: null, previous: null, results: [
        { id: 7, device: 1, device_name: "Cold room A", device_uid: "dev-1", kind: "temp_high", status: "open",
          message: "", threshold: 8, first_value: 9, peak_value: 9.3, last_value: 9, opened_at: "2026-01-01T00:00:00Z",
          acknowledged_at: null, acknowledged_by: null, resolved_at: null, resolved_by: null, auto_resolved: false,
          comment: "", duration_minutes: 5 },
      ] },
    });
    renderAt("/", <DashboardPage />);
    expect(await screen.findByText("2 / 3")).toBeInTheDocument();
    expect(screen.getByText("95.0%")).toBeInTheDocument();
    expect(screen.getByText("Temperature too high")).toBeInTheDocument();
    expect(screen.getAllByText("Cold room A").length).toBeGreaterThan(0);
  });

  it("does not crash when the API returns unexpected shapes", async () => {
    tokenStore.set("token", "refresh");
    mockApi({
      "/auth/me/": ME,
      "/statistics/overview/": {},
      "/statistics/devices/": { detail: "weird" },
      "/statistics/timeseries/": null,
      "/incidents/": { results: undefined },
    });
    renderAt("/", <DashboardPage />);
    expect(await screen.findByText("No devices assigned to you yet.")).toBeInTheDocument();
    expect(screen.getByText("No incidents to show.")).toBeInTheDocument();
  });
});

describe("DevicesPage", () => {
  it("lists devices from a paginated response and shows LED controls for admins", async () => {
    tokenStore.set("token", "refresh");
    mockApi({
      "/auth/me/": ME,
      "/devices/": { count: 1, next: null, previous: null, results: [
        { id: 1, uid: "dev-1", name: "Freezer B", location: "Zone 2", mqtt_topic: "t", control_topic: "c",
          is_active: true, temp_min: -25, temp_max: -15, humidity_min: 20, humidity_max: 80, last_seen_at: null,
          connectivity_status: "offline", led_state: false, latest_measurement: null, active_incidents: 0,
          assignments: [], created_at: "", updated_at: "" },
      ] },
    });
    renderAt("/devices", <DevicesPage />);
    expect(await screen.findByText("Freezer B")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Toggle" })).toBeInTheDocument());
  });
});
