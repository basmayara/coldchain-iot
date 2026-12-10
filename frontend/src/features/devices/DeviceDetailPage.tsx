import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import ErrorBox from "../../components/ErrorBox";
import Spinner from "../../components/Spinner";
import StatusBadge from "../../components/StatusBadge";
import { useAsync } from "../../hooks/useAsync";
import { REFRESH_SECONDS, useInterval } from "../../hooks/useInterval";
import { asArray } from "../../lib/array";
import { fmtDate, fmtNumber } from "../../lib/format";
import { deleteDevice, deviceMeasurements, getDevice, updateDevice, updateThresholds } from "../../services/devices";
import { listIncidents } from "../../services/incidents";
import { getTimeseries } from "../../services/statistics";
import type { Measurement } from "../../types";
import { useAuth } from "../auth/AuthContext";
import MetricChart from "../dashboard/MetricChart";
import IncidentTable from "../shared/IncidentTable";
import PageHeader from "../shared/PageHeader";
import DeviceForm from "./DeviceForm";
import LedControl from "./LedControl";

export default function DeviceDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const { hasRole } = useAuth();
  const [editing, setEditing] = useState(false);
  const { data, error, loading, reload } = useAsync(async () => {
    const [device, measurements, incidents, series] = await Promise.all([
      getDevice(id),
      deviceMeasurements(Number(id), 50),
      listIncidents({ device: id }),
      getTimeseries(24, Number(id)),
    ]);
    return { device, measurements, incidents, series };
  }, [id]);
  useInterval(() => void reload(), REFRESH_SECONDS);

  if (loading && !data) return <Spinner />;
  if (!data) return <ErrorBox message={error ?? "Device not found"} onRetry={reload} />;
  const { device } = data;
  const isAdmin = hasRole("admin");

  return (
    <>
      <PageHeader
        title={device.name}
        actions={
          <>
            <StatusBadge status={device.connectivity_status} />
            {hasRole("admin", "supervisor") && (
              <button type="button" className="btn" onClick={() => setEditing((v) => !v)}>
                {isAdmin ? "Edit device" : "Edit thresholds"}
              </button>
            )}
            {isAdmin && (
              <button
                type="button"
                className="btn btn-danger"
                onClick={async () => {
                  if (window.confirm(`Delete ${device.name} and all its data?`)) {
                    await deleteDevice(device.id);
                    navigate("/devices");
                  }
                }}
              >
                Delete
              </button>
            )}
          </>
        }
      />
      <ErrorBox message={error} onRetry={reload} />
      {editing && (
        <DeviceForm
          initial={device}
          thresholdsOnly={!isAdmin}
          onCancel={() => setEditing(false)}
          onSubmit={async (input) => {
            if (isAdmin) await updateDevice(device.id, input);
            else await updateThresholds(device.id, input);
            setEditing(false);
            await reload();
          }}
        />
      )}
      <section className="card details">
        <dl>
          <dt>UID</dt><dd>{device.uid}</dd>
          <dt>Location</dt><dd>{device.location || "—"}</dd>
          <dt>Sensor topic</dt><dd><code>{device.mqtt_topic}</code></dd>
          <dt>Control topic</dt><dd><code>{device.control_topic}</code></dd>
          <dt>Temperature range</dt><dd>{device.temp_min} … {device.temp_max} °C</dd>
          <dt>Humidity range</dt><dd>{device.humidity_min} … {device.humidity_max} %</dd>
          <dt>Last seen</dt><dd>{fmtDate(device.last_seen_at)}</dd>
          <dt>Assigned to</dt>
          <dd>{asArray<{ id: number; user_detail?: { username: string }; role: string }>(device.assignments)
            .map((a) => `${a.user_detail?.username ?? "?"} (${a.role})`).join(", ") || "—"}</dd>
        </dl>
        {hasRole("admin", "supervisor") && <LedControl device={device} />}
      </section>
      <div className="chart-grid">
        <MetricChart title="Temperature, hourly average (24 h)" unit="°C" metric="temperature_avg" points={data.series} />
        <MetricChart title="Humidity, hourly average (24 h)" unit="%" metric="humidity_avg" points={data.series} />
      </div>
      <section className="card">
        <h2>Incidents</h2>
        <IncidentTable incidents={data.incidents} onChanged={reload} />
      </section>
      <section className="card">
        <h2>Latest readings</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Recorded</th><th>Received</th><th className="num">Temperature</th><th className="num">Humidity</th><th className="num">Seq</th></tr>
            </thead>
            <tbody>
              {asArray<Measurement>(data.measurements).map((m) => (
                <tr key={m.id}>
                  <td>{fmtDate(m.recorded_at)}</td>
                  <td>{fmtDate(m.received_at)}</td>
                  <td className="num">{fmtNumber(m.temperature, 1, " °C")}</td>
                  <td className="num">{fmtNumber(m.humidity, 1, " %")}</td>
                  <td className="num">{m.sequence ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
