export type Role = "admin" | "supervisor" | "worker";
export type Connectivity = "online" | "offline" | "unknown";
export type IncidentStatus = "open" | "acknowledged" | "resolved";
export type IncidentKind =
  | "temp_high"
  | "temp_low"
  | "humidity_high"
  | "humidity_low"
  | "temp_anomaly"
  | "humidity_anomaly"
  | "offline";

export interface Paginated<T> {
  count: number;
  next: string | null;
  previous: string | null;
  results: T[];
}

export interface User {
  id: number;
  username: string;
  first_name: string;
  last_name: string;
  email: string;
  is_active: boolean;
  role: Role;
  phone: string;
  date_joined?: string;
  last_login?: string | null;
}

export interface UserBrief {
  id: number;
  username: string;
  first_name: string;
  last_name: string;
  role: Role;
}

export interface Assignment {
  id: number;
  device: number;
  device_name: string;
  user: number;
  user_detail: UserBrief;
  role: "supervisor" | "worker";
  assigned_at: string;
}

export interface LatestMeasurement {
  temperature: number;
  humidity: number;
  recorded_at: string;
  received_at: string;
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
  latest_measurement: LatestMeasurement | null;
  active_incidents: number;
  assignments: Assignment[];
  created_at: string;
  updated_at: string;
}

export type DeviceInput = Pick<
  Device,
  "uid" | "name" | "location" | "mqtt_topic" | "is_active" | "temp_min" | "temp_max" | "humidity_min" | "humidity_max"
>;

export interface Measurement {
  id: number;
  device: number;
  device_uid: string;
  temperature: number;
  humidity: number;
  sequence: number | null;
  recorded_at: string;
  received_at: string;
}

export interface Incident {
  id: number;
  device: number;
  device_name: string;
  device_uid: string;
  kind: IncidentKind;
  status: IncidentStatus;
  message: string;
  threshold: number | null;
  first_value: number | null;
  peak_value: number | null;
  last_value: number | null;
  opened_at: string;
  acknowledged_at: string | null;
  acknowledged_by: UserBrief | null;
  resolved_at: string | null;
  resolved_by: UserBrief | null;
  auto_resolved: boolean;
  comment: string;
  duration_minutes: number;
}

export interface Overview {
  window_hours: number;
  generated_at: string;
  devices: { total: number; active: number; online: number; offline: number; unknown: number };
  measurements: { count: number; in_range: number; compliance_rate: number | null };
  temperature: { avg: number | null; min: number | null; max: number | null };
  humidity: { avg: number | null; min: number | null; max: number | null };
  incidents: {
    open: number;
    acknowledged: number;
    resolved_in_window: number;
    opened_in_window: number;
    active_by_kind: Partial<Record<IncidentKind, number>>;
    mttr_minutes: number | null;
  };
}

export interface DeviceStats {
  device_id: number;
  uid: string;
  name: string;
  connectivity_status: Connectivity;
  last_seen_at: string | null;
  latest: { temperature: number; humidity: number; recorded_at: string } | null;
  count: number;
  temperature: { avg: number | null; min: number | null; max: number | null };
  humidity_avg: number | null;
  compliance_rate: number | null;
  active_incidents: number;
}

export interface TimeseriesPoint {
  bucket: string;
  device_id: number;
  device_name: string;
  temperature_avg: number | null;
  temperature_min: number | null;
  temperature_max: number | null;
  humidity_avg: number | null;
  count: number;
}

export type ResourceKind = "cold_room" | "freezer" | "fridge" | "truck" | "container" | "other";

export interface Resource {
  id: number;
  name: string;
  kind: ResourceKind;
  location: string;
  description: string;
  capacity: string;
  device: number | null;
  device_name: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface LoginResponse {
  access: string;
  refresh: string;
  user: User;
}
