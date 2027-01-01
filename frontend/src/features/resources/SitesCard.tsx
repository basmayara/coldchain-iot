import { useState, type FormEvent } from "react";
import ErrorBox from "../../components/ErrorBox";
import { useAsync } from "../../hooks/useAsync";
import { asArray } from "../../lib/array";
import { createAgency, createCity, deleteAgency, deleteCity, listCities } from "../../services/resources";
import type { Agency, City } from "../../types";

/** Cities and their agencies. Each resource belongs to one agency. */
export default function SitesCard({ agencies, onChanged }: { agencies: Agency[]; onChanged: () => Promise<void> }) {
  const { data, error, reload } = useAsync(listCities, []);
  const cities = asArray<City>(data);
  const [city, setCity] = useState({ code: "", name: "" });
  const [agency, setAgency] = useState({ code: "", name: "", city: "", address: "" });
  const [failure, setFailure] = useState<string | null>(null);

  async function run(action: () => Promise<unknown>) {
    setFailure(null);
    try {
      await action();
      await Promise.all([reload(), onChanged()]);
      return true;
    } catch (err) {
      setFailure(err instanceof Error ? err.message : String(err));
      return false;
    }
  }

  async function addCity(event: FormEvent) {
    event.preventDefault();
    if (await run(() => createCity(city))) setCity({ code: "", name: "" });
  }
  async function addAgency(event: FormEvent) {
    event.preventDefault();
    if (await run(() => createAgency({ ...agency, city: Number(agency.city) }))) {
      setAgency({ code: "", name: "", city: "", address: "" });
    }
  }

  return (
    <section className="card">
      <h2>Cities and agencies</h2>
      <ErrorBox message={failure ?? error} />
      <div className="table-wrap">
        <table>
          <thead><tr><th>City</th><th>Agency</th><th>Address</th><th aria-label="Actions" /></tr></thead>
          <tbody>
            {cities.flatMap((c) => {
              const own = agencies.filter((a) => a.city === c.id);
              if (own.length === 0) {
                return [
                  <tr key={`c${c.id}`}>
                    <td>{c.name} ({c.code})</td><td>—</td><td>—</td>
                    <td className="actions">
                      <button type="button" className="btn btn-small btn-danger" onClick={() => run(() => deleteCity(c.id))}>Delete city</button>
                    </td>
                  </tr>,
                ];
              }
              return own.map((a) => (
                <tr key={`a${a.id}`}>
                  <td>{c.name} ({c.code})</td><td>{a.name} ({a.code})</td><td>{a.address || "—"}</td>
                  <td className="actions">
                    <button
                      type="button"
                      className="btn btn-small btn-danger"
                      onClick={() => window.confirm(`Delete ${a.name}?`) && run(() => deleteAgency(a.id))}
                    >
                      Delete agency
                    </button>
                  </td>
                </tr>
              ));
            })}
            {cities.length === 0 && <tr><td colSpan={4} className="muted">No cities yet.</td></tr>}
          </tbody>
        </table>
      </div>
      <form className="form-grid" style={{ marginTop: 16 }} onSubmit={addCity}>
        <label>City code<input value={city.code} onChange={(e) => setCity({ ...city, code: e.target.value })} required /></label>
        <label>City name<input value={city.name} onChange={(e) => setCity({ ...city, name: e.target.value })} required /></label>
        <div className="form-actions"><button type="submit" className="btn">Add city</button></div>
      </form>
      {cities.length > 0 && (
        <form className="form-grid" style={{ marginTop: 16 }} onSubmit={addAgency}>
          <label>Agency code<input value={agency.code} onChange={(e) => setAgency({ ...agency, code: e.target.value })} required /></label>
          <label>Agency name<input value={agency.name} onChange={(e) => setAgency({ ...agency, name: e.target.value })} required /></label>
          <label>
            In city
            <select value={agency.city} onChange={(e) => setAgency({ ...agency, city: e.target.value })} required>
              <option value="">Choose…</option>
              {cities.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label>Address<input value={agency.address} onChange={(e) => setAgency({ ...agency, address: e.target.value })} /></label>
          <div className="form-actions"><button type="submit" className="btn">Add agency</button></div>
        </form>
      )}
    </section>
  );
}
