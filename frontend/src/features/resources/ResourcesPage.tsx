import { useState, type FormEvent } from "react";
import ErrorBox from "../../components/ErrorBox";
import Spinner from "../../components/Spinner";
import { useAsync } from "../../hooks/useAsync";
import { asArray } from "../../lib/array";
import { RESOURCE_LABELS } from "../../lib/format";
import { listDevices } from "../../services/devices";
import { createResource, deleteResource, listAgencies, listResources, updateResource, type ResourceInput } from "../../services/resources";
import type { Agency, Device, Resource, ResourceKind } from "../../types";
import { useAuth } from "../auth/AuthContext";
import PageHeader from "../shared/PageHeader";
import SitesCard from "./SitesCard";

const EMPTY: ResourceInput = { name: "", kind: "cold_room", location: "", capacity: "", description: "", device: null, agency: null, product: "", exposure_limit_minutes: null };

export default function ResourcesPage() {
  const { hasRole } = useAuth();
  const canEdit = hasRole("admin", "supervisor");
  const { data, error, loading, reload } = useAsync(
    async () => ({ resources: await listResources(), devices: await listDevices(), agencies: await listAgencies() }),
    [],
  );
  const [editing, setEditing] = useState<Resource | "new" | null>(null);
  const [form, setForm] = useState<ResourceInput>(EMPTY);
  const [formError, setFormError] = useState<string | null>(null);

  const resources = asArray<Resource>(data?.resources);
  const devices = asArray<Device>(data?.devices);
  const agencies = asArray<Agency>(data?.agencies);

  function open(resource: Resource | "new") {
    setEditing(resource);
    setFormError(null);
    setForm(resource === "new" ? EMPTY : {
      name: resource.name, kind: resource.kind, location: resource.location,
      capacity: resource.capacity, description: resource.description, device: resource.device,
      agency: resource.agency, product: resource.product, exposure_limit_minutes: resource.exposure_limit_minutes,
    });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    try {
      if (editing === "new") await createResource(form);
      else if (editing) await updateResource(editing.id, form);
      setEditing(null);
      await reload();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <>
      <PageHeader
        title="Resources"
        actions={canEdit && <button type="button" className="btn btn-primary" onClick={() => open("new")}>Add resource</button>}
      />
      {editing && (
        <form className="card form-grid" onSubmit={submit}>
          <label>Name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></label>
          <label>
            Type
            <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as ResourceKind })}>
              {Object.entries(RESOURCE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label>Location<input value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} /></label>
          <label>Capacity<input value={form.capacity} onChange={(e) => setForm({ ...form, capacity: e.target.value })} /></label>
          <label>
            Monitoring device
            <select
              value={form.device ?? ""}
              onChange={(e) => setForm({ ...form, device: e.target.value ? Number(e.target.value) : null })}
            >
              <option value="">None</option>
              {devices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </label>
          <label>
            Agency
            <select
              value={form.agency ?? ""}
              onChange={(e) => setForm({ ...form, agency: e.target.value ? Number(e.target.value) : null })}
            >
              <option value="">None</option>
              {agencies.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.city_name})</option>)}
            </select>
          </label>
          <label>Product stored<input value={form.product ?? ""} onChange={(e) => setForm({ ...form, product: e.target.value })} /></label>
          <label>
            Longest time out of range (minutes)
            <input
              type="number"
              min={1}
              value={form.exposure_limit_minutes ?? ""}
              onChange={(e) => setForm({ ...form, exposure_limit_minutes: e.target.value ? Number(e.target.value) : null })}
            />
          </label>
          <label className="full">Description<textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label>
          {formError && <div role="alert" className="alert alert-error full">{formError}</div>}
          <div className="full form-actions">
            <button type="button" className="btn" onClick={() => setEditing(null)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Save</button>
          </div>
        </form>
      )}
      <ErrorBox message={error} onRetry={reload} />
      {loading && !data ? <Spinner /> : (
        <section className="card">
          {resources.length === 0 ? <p className="muted">No resources yet.</p> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Name</th><th>Type</th><th>City / agency</th><th>Location</th><th>Product</th><th>Max out of range</th><th>Device</th><th aria-label="Actions" /></tr></thead>
                <tbody>
                  {resources.map((r) => (
                    <tr key={r.id}>
                      <td>{r.name}</td>
                      <td>{RESOURCE_LABELS[r.kind] ?? r.kind}</td>
                      <td>{r.agency_name ? `${r.city_name} / ${r.agency_name}` : "—"}</td>
                      <td>{r.location || "—"}</td>
                      <td>{r.product || "—"}</td>
                      <td>{r.exposure_limit_minutes ? `${r.exposure_limit_minutes} min` : "—"}</td>
                      <td>{r.device_name ?? "—"}</td>
                      <td className="actions">
                        {canEdit && <button type="button" className="btn btn-small" onClick={() => open(r)}>Edit</button>}
                        {canEdit && (
                          <button
                            type="button"
                            className="btn btn-small btn-danger"
                            onClick={async () => {
                              if (window.confirm(`Delete ${r.name}?`)) {
                                await deleteResource(r.id);
                                await reload();
                              }
                            }}
                          >
                            Delete
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
      {hasRole("admin") && <SitesCard agencies={agencies} onChanged={reload} />}
    </>
  );
}
