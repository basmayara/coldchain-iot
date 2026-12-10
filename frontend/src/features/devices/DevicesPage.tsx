import { useState } from "react";
import { Link } from "react-router-dom";
import ErrorBox from "../../components/ErrorBox";
import Spinner from "../../components/Spinner";
import StatusBadge from "../../components/StatusBadge";
import { useAsync } from "../../hooks/useAsync";
import { REFRESH_SECONDS, useInterval } from "../../hooks/useInterval";
import { asArray } from "../../lib/array";
import { fmtNumber, timeAgo } from "../../lib/format";
import { createDevice, listDevices } from "../../services/devices";
import type { Device } from "../../types";
import { useAuth } from "../auth/AuthContext";
import PageHeader from "../shared/PageHeader";
import DeviceForm from "./DeviceForm";
import LedControl from "./LedControl";

export default function DevicesPage() {
  const { hasRole } = useAuth();
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState("");
  const { data, error, loading, reload } = useAsync(listDevices, []);
  useInterval(() => void reload(), REFRESH_SECONDS);

  const devices = asArray<Device>(data).filter((d) =>
    `${d.name} ${d.uid} ${d.location}`.toLowerCase().includes(search.toLowerCase()),
  );

  return (
    <>
      <PageHeader
        title="Devices"
        actions={
          <>
            <input placeholder="Search…" aria-label="Search devices" value={search} onChange={(e) => setSearch(e.target.value)} />
            {hasRole("admin") && (
              <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>Add device</button>
            )}
          </>
        }
      />
      {creating && (
        <DeviceForm
          onCancel={() => setCreating(false)}
          onSubmit={async (input) => {
            await createDevice(input);
            setCreating(false);
            await reload();
          }}
        />
      )}
      <ErrorBox message={error} onRetry={reload} />
      {loading && !data && <Spinner />}
      {data && devices.length === 0 && <p className="muted">No devices found.</p>}
      <div className="device-grid">
        {devices.map((device) => (
          <article key={device.id} className="card device-card">
            <header>
              <Link to={`/devices/${device.id}`}><h2>{device.name}</h2></Link>
              <StatusBadge status={device.connectivity_status} />
            </header>
            <p className="muted small">{device.uid} · {device.location || "no location"}</p>
            <div className="reading">
              <div>
                <span className="reading-value">{fmtNumber(device.latest_measurement?.temperature, 1, " °C")}</span>
                <span className="muted small">range {device.temp_min}…{device.temp_max} °C</span>
              </div>
              <div>
                <span className="reading-value">{fmtNumber(device.latest_measurement?.humidity, 1, " %")}</span>
                <span className="muted small">range {device.humidity_min}…{device.humidity_max} %</span>
              </div>
            </div>
            <p className="small">
              Last seen {timeAgo(device.last_seen_at)} · {device.active_incidents} active incident(s)
              {!device.is_active && <strong> · inactive</strong>}
            </p>
            {hasRole("admin", "supervisor") && <LedControl device={device} />}
          </article>
        ))}
      </div>
    </>
  );
}
