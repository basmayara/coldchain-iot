import { useState, type FormEvent } from "react";
import type { Device, DeviceInput } from "../../types";

const EMPTY: DeviceInput = {
  uid: "",
  name: "",
  location: "",
  mqtt_topic: "",
  is_active: true,
  temp_min: 2,
  temp_max: 8,
  humidity_min: 30,
  humidity_max: 70,
};

interface Props {
  initial?: Device;
  thresholdsOnly?: boolean;
  onSubmit: (input: DeviceInput) => Promise<void>;
  onCancel: () => void;
}

export default function DeviceForm({ initial, thresholdsOnly = false, onSubmit, onCancel }: Props) {
  const [form, setForm] = useState<DeviceInput>(initial ? { ...EMPTY, ...initial } : EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const set = <K extends keyof DeviceInput>(key: K, value: DeviceInput[K]) => setForm((f) => ({ ...f, [key]: value }));
  const num = (key: "temp_min" | "temp_max" | "humidity_min" | "humidity_max") => (
    <label>
      {key.replace("_", " ")}
      <input type="number" step="0.1" value={form[key]} onChange={(e) => set(key, Number(e.target.value))} required />
    </label>
  );

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (form.temp_min >= form.temp_max || form.humidity_min >= form.humidity_max) {
      setError("Each minimum must be lower than its maximum.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSubmit(form);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="card form-grid" onSubmit={submit}>
      {!thresholdsOnly && (
        <>
          <label>
            UID
            <input
              value={form.uid}
              onChange={(e) => {
                const uid = e.target.value;
                setForm((f) => ({
                  ...f,
                  uid,
                  mqtt_topic: !initial && (!f.mqtt_topic || f.mqtt_topic === `coldchain/sensors/${f.uid}`)
                    ? `coldchain/sensors/${uid}`
                    : f.mqtt_topic,
                }));
              }}
              required
              disabled={Boolean(initial)}
            />
          </label>
          <label>
            Name
            <input value={form.name} onChange={(e) => set("name", e.target.value)} required />
          </label>
          <label>
            Location
            <input value={form.location} onChange={(e) => set("location", e.target.value)} />
          </label>
          <label>
            MQTT topic
            <input value={form.mqtt_topic} onChange={(e) => set("mqtt_topic", e.target.value)} required />
          </label>
          <label className="checkbox">
            <input type="checkbox" checked={form.is_active} onChange={(e) => set("is_active", e.target.checked)} />
            Active
          </label>
        </>
      )}
      {num("temp_min")}
      {num("temp_max")}
      {num("humidity_min")}
      {num("humidity_max")}
      {error && <div role="alert" className="alert alert-error full">{error}</div>}
      <div className="full form-actions">
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
        <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? "Saving…" : "Save"}</button>
      </div>
    </form>
  );
}
