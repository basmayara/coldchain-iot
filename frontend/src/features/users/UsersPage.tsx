import { useState, type FormEvent } from "react";
import ErrorBox from "../../components/ErrorBox";
import Spinner from "../../components/Spinner";
import { useAsync } from "../../hooks/useAsync";
import { asArray } from "../../lib/array";
import { fmtDate } from "../../lib/format";
import { createAssignment, deleteAssignment, listAssignments, listDevices } from "../../services/devices";
import { createUser, deleteUser, listUsers, updateUser, type UserInput } from "../../services/users";
import type { Assignment, Device, Role, User } from "../../types";
import { useAuth } from "../auth/AuthContext";
import PageHeader from "../shared/PageHeader";

const ROLES: Role[] = ["admin", "supervisor", "worker"];
const EMPTY: UserInput = { username: "", first_name: "", last_name: "", role: "worker", password: "" };

export default function UsersPage() {
  const { user: me } = useAuth();
  const { data, error, loading, reload } = useAsync(async () => {
    const [users, devices, assignments] = await Promise.all([listUsers(), listDevices(), listAssignments()]);
    return { users, devices, assignments };
  }, []);
  const [form, setForm] = useState<UserInput | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [assign, setAssign] = useState<{ user: string; device: string }>({ user: "", device: "" });
  const [actionError, setActionError] = useState<string | null>(null);

  const users = asArray<User>(data?.users);
  const devices = asArray<Device>(data?.devices);
  const assignments = asArray<Assignment>(data?.assignments);

  async function guarded(fn: () => Promise<unknown>) {
    setActionError(null);
    try {
      await fn();
      await reload();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!form) return;
    try {
      await createUser(form);
      setForm(null);
      await reload();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <>
      <PageHeader
        title="Users & roles"
        actions={<button type="button" className="btn btn-primary" onClick={() => { setForm(EMPTY); setFormError(null); }}>Add user</button>}
      />
      {form && (
        <form className="card form-grid" onSubmit={submit}>
          <label>Username<input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} required /></label>
          <label>First name<input value={form.first_name} onChange={(e) => setForm({ ...form, first_name: e.target.value })} /></label>
          <label>Last name<input value={form.last_name} onChange={(e) => setForm({ ...form, last_name: e.target.value })} /></label>
          <label>
            Role
            <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
              {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </label>
          <label>Password<input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required autoComplete="new-password" /></label>
          {formError && <div role="alert" className="alert alert-error full">{formError}</div>}
          <div className="full form-actions">
            <button type="button" className="btn" onClick={() => setForm(null)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Create</button>
          </div>
        </form>
      )}
      <ErrorBox message={error ?? actionError} onRetry={reload} />
      {loading && !data ? <Spinner /> : (
        <>
          <section className="card">
            <h2>Users</h2>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Username</th><th>Name</th><th>Role</th><th>Active</th><th>Last login</th><th aria-label="Actions" /></tr></thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id}>
                      <td>{u.username}</td>
                      <td>{[u.first_name, u.last_name].filter(Boolean).join(" ") || "—"}</td>
                      <td>
                        <select
                          aria-label={`Role of ${u.username}`}
                          value={u.role}
                          disabled={u.id === me?.id}
                          onChange={(e) => guarded(() => updateUser(u.id, { role: e.target.value as Role }))}
                        >
                          {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
                        </select>
                      </td>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`${u.username} active`}
                          checked={u.is_active}
                          disabled={u.id === me?.id}
                          onChange={(e) => guarded(() => updateUser(u.id, { is_active: e.target.checked }))}
                        />
                      </td>
                      <td>{fmtDate(u.last_login)}</td>
                      <td className="actions">
                        {u.id !== me?.id && (
                          <button
                            type="button"
                            className="btn btn-small btn-danger"
                            onClick={() => window.confirm(`Delete ${u.username}?`) && guarded(() => deleteUser(u.id))}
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
          </section>
          <section className="card">
            <h2>Device assignments</h2>
            <form
              className="inline-form"
              onSubmit={(e) => {
                e.preventDefault();
                const target = users.find((u) => String(u.id) === assign.user);
                if (!target || !assign.device) return;
                void guarded(() =>
                  createAssignment(Number(assign.device), target.id, target.role === "supervisor" ? "supervisor" : "worker"),
                );
              }}
            >
              <select aria-label="User" value={assign.user} onChange={(e) => setAssign({ ...assign, user: e.target.value })}>
                <option value="">Select user…</option>
                {users.filter((u) => u.role !== "admin").map((u) => <option key={u.id} value={u.id}>{u.username} ({u.role})</option>)}
              </select>
              <select aria-label="Device" value={assign.device} onChange={(e) => setAssign({ ...assign, device: e.target.value })}>
                <option value="">Select device…</option>
                {devices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
              <button type="submit" className="btn btn-primary">Assign</button>
            </form>
            {assignments.length === 0 ? <p className="muted">No assignments.</p> : (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Device</th><th>User</th><th>Role</th><th aria-label="Actions" /></tr></thead>
                  <tbody>
                    {assignments.map((a) => (
                      <tr key={a.id}>
                        <td>{a.device_name}</td>
                        <td>{a.user_detail?.username ?? a.user}</td>
                        <td>{a.role}</td>
                        <td className="actions">
                          <button type="button" className="btn btn-small" onClick={() => guarded(() => deleteAssignment(a.id))}>Remove</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </>
  );
}
