import type { Connectivity, IncidentStatus } from "../types";

const ICONS: Record<string, string> = {
  online: "●",
  offline: "▲",
  unknown: "○",
  open: "▲",
  acknowledged: "◆",
  resolved: "✓",
  critical: "▲",
  warning: "◆",
};

/** An alert is either seen or not seen; the discussion is separate. */
const LABELS: Record<string, string> = { open: "Not seen", acknowledged: "Seen" };

const TONES: Record<string, string> = {
  online: "good",
  offline: "critical",
  unknown: "neutral",
  open: "critical",
  acknowledged: "warning",
  resolved: "good",
  critical: "critical",
  warning: "warning",
};

/** Status is never color-only: every badge has an icon and a text label. */
export default function StatusBadge({ status }: { status: Connectivity | IncidentStatus | string }) {
  const tone = TONES[status] ?? "neutral";
  return (
    <span className={`badge badge-${tone}`}>
      <span className="badge-icon" aria-hidden="true">{ICONS[status] ?? "○"}</span> {LABELS[status] ?? status}
    </span>
  );
}
