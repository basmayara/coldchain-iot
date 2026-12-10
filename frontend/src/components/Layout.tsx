import { NavLink, Outlet } from "react-router-dom";
import { useAuth } from "../features/auth/AuthContext";

export default function Layout() {
  const { user, logout, hasRole } = useAuth();
  return (
    <div className="layout">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">❄</span>
          <span>Cold Chain Monitor</span>
        </div>
        <nav>
          <NavLink to="/" end>Dashboard</NavLink>
          <NavLink to="/devices">Devices</NavLink>
          <NavLink to="/incidents">Incidents</NavLink>
          <NavLink to="/resources">Resources</NavLink>
          {hasRole("admin") && <NavLink to="/users">Users</NavLink>}
        </nav>
        <div className="user-box">
          <span>
            {user?.username} <span className="muted">({user?.role})</span>
          </span>
          <button type="button" className="btn btn-small" onClick={logout}>
            Sign out
          </button>
        </div>
      </header>
      <main className="content">
        <Outlet />
      </main>
    </div>
  );
}
