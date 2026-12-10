import { useState } from "react";
import { sendLedCommand } from "../../services/devices";
import type { Device } from "../../types";

export default function LedControl({ device, onChanged }: { device: Device; onChanged?: (state: boolean) => void }) {
  const [state, setState] = useState(device.led_state);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function send(command: "on" | "off" | "toggle") {
    setBusy(true);
    setError(null);
    try {
      const result = await sendLedCommand(device.id, command);
      setState(result.led_state);
      setMessage(`Sent "${String(result.payload?.led ?? command)}" to ${result.topic}`);
      onChanged?.(result.led_state);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="led-control">
      <span className={`led ${state ? "led-on" : ""}`} aria-hidden="true" />
      <span>LED is <strong>{state ? "ON" : "OFF"}</strong></span>
      <button type="button" className="btn btn-small" disabled={busy} onClick={() => send("on")}>On</button>
      <button type="button" className="btn btn-small" disabled={busy} onClick={() => send("off")}>Off</button>
      <button type="button" className="btn btn-small" disabled={busy} onClick={() => send("toggle")}>Toggle</button>
      {message && !error && <span className="muted small">{message}</span>}
      {error && <span role="alert" className="text-error small">{error}</span>}
    </div>
  );
}
