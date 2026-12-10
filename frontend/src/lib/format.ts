export function fmtNumber(value: number | null | undefined, digits = 1, unit = ""): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return `${value.toFixed(digits)}${unit}`;
}

export function fmtDate(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString();
}

export function fmtHour(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function timeAgo(value: string | null | undefined, now = Date.now()): string {
  if (!value) return "never";
  const seconds = Math.round((now - new Date(value).getTime()) / 1000);
  if (Number.isNaN(seconds)) return "—";
  if (seconds < 60) return `${Math.max(seconds, 0)}s ago`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)} h ago`;
  return `${Math.round(seconds / 86400)} d ago`;
}

export const INCIDENT_LABELS: Record<string, string> = {
  temp_high: "Temperature too high",
  temp_low: "Temperature too low",
  humidity_high: "Humidity too high",
  humidity_low: "Humidity too low",
  temp_anomaly: "Unusual temperature pattern",
  humidity_anomaly: "Unusual humidity pattern",
  offline: "Device offline",
};

export const RESOURCE_LABELS: Record<string, string> = {
  cold_room: "Cold room",
  freezer: "Freezer",
  fridge: "Refrigerator",
  truck: "Refrigerated truck",
  container: "Container",
  other: "Other",
};
