export type Role = "admin" | "supervisor" | "worker";
export type Connectivity = "online" | "offline" | "unknown";

export interface User {
  id: number;
  username: string;
  role: Role;
  first_name: string;
  last_name: string;
}

export interface Device {
  id: number;
  uid: string;
  name: string;
  location: string;
  mqtt_topic: string;
  control_topic: string;
  is_active: boolean;
  temp_min: number;
  temp_max: number;
  humidity_min: number;
  humidity_max: number;
  last_seen_at: string | null;
  connectivity_status: Connectivity;
  led_state: boolean;
  latest_measurement: { temperature: number; humidity: number; recorded_at: string } | null;
  active_incidents: number;
}

export interface Measurement {
  id: number;
  temperature: number;
  humidity: number;
  recorded_at: string;
}

export interface Incident {
  id: number;
  device: number;
  device_name: string;
  kind: string;
  status: "open" | "acknowledged" | "resolved";
  message: string;
  opened_at: string;
  peak_value: number | null;
}

export interface Overview {
  devices: { total: number; online: number; offline: number };
  measurements: { count: number; compliance_rate: number | null };
  temperature: { avg: number | null };
  humidity: { avg: number | null };
  incidents: { open: number; acknowledged: number };
}
