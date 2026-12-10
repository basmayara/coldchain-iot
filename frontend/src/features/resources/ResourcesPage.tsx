import { useState, type FormEvent } from "react";
import ErrorBox from "../../components/ErrorBox";
import Spinner from "../../components/Spinner";
import { useAsync } from "../../hooks/useAsync";
import { asArray } from "../../lib/array";
import { RESOURCE_LABELS } from "../../lib/format";
import { listDevices } from "../../services/devices";
import { createResource, deleteResource, listResources, updateResource, type ResourceInput } from "../../services/resources";
import type { Device, Resource, ResourceKind } from "../../types";
import { useAuth } from "../auth/AuthContext";
import PageHeader from "../shared/PageHeader";

const EMPTY: ResourceInput = { name: "", kind: "cold_room", location: "", capacity: "", description: "", device: null };

export default function ResourcesPage() {
  const { hasRole } = useAuth();
  const canEdit = hasRole("admin", "supervisor");
  const { data, error, loading, reload } = useAsync(
    async () => ({ resources: await listResources(), devices: await listDevices() }),
    [],
  );
  const [editing, setEditing] = useState<Resource | "new" | null>(null);
  const [form, setForm] = useState<ResourceInput>(EMPTY);
  const [formError, setFormError] = useState<string | null>(null);

  const resources = asArray<Resource>(data?.resources);
  const devices = asArray<Device>(data?.devices);

  function open(resource: Resource | "new") {
    setEditing(resource);
    setFormError(null);
    setForm(resource === "new" ? EMPTY : {
      name: resource.name, kind: resource.kind, location: resource.location,
      capacity: resource.capacity, description: resource.description, device: resource.device,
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
                <thead><tr><th>Name</th><th>Type</th><th>Location</th><th>Capacity</th><th>Device</th><th aria-label="Actions" /></tr></thead>
                <tbody>
                  {resources.map((r) => (
                    <tr key={r.id}>
                      <td>{r.name}</td>
                      <td>{RESOURCE_LABELS[r.kind] ?? r.kind}</td>
                      <td>{r.location || "—"}</td>
                      <td>{r.capacity || "—"}</td>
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
    </>
  );
}
