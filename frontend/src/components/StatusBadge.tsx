import type { Connectivity, IncidentStatus } from "../types";

const ICONS: Record<string, string> = {
  online: "●",
  offline: "▲",
  unknown: "○",
  open: "▲",
  acknowledged: "◆",
  resolved: "✓",
};

const TONES: Record<string, string> = {
  online: "good",
  offline: "critical",
  unknown: "neutral",
  open: "critical",
  acknowledged: "warning",
  resolved: "good",
};

/** Status is never color-only: every badge has an icon and a text label. */
export default function StatusBadge({ status }: { status: Connectivity | IncidentStatus | string }) {
  const tone = TONES[status] ?? "neutral";
  return (
    <span className={`badge badge-${tone}`}>
      <span className="badge-icon" aria-hidden="true">{ICONS[status] ?? "○"}</span> {status}
    </span>
  );
}
