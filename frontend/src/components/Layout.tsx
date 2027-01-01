import { useEffect } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../features/auth/AuthContext";
import { useAsync } from "../hooks/useAsync";
import { useInterval } from "../hooks/useInterval";
import { unreadCount } from "../services/notifications";

export default function Layout() {
  const { user, logout, hasRole } = useAuth();
  const { pathname } = useLocation();
  const { data: unread = 0, reload } = useAsync(unreadCount, []);
  useInterval(() => void reload(), 10);
  useEffect(() => void reload(), [pathname, reload]);
  return (
    <div className="layout">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">❄</span>
          <span>Cold Chain Monitor</span>
        </div>
        <nav>
          <NavLink to="/" end>Dashboard</NavLink>
          <NavLink to="/incidents">Incidents</NavLink>
          <NavLink to="/devices">Devices</NavLink>
          <NavLink to="/measurements">Measurements</NavLink>
          <NavLink to="/resources">Resources</NavLink>
          <NavLink to="/reports">Reports</NavLink>
          {hasRole("admin") && <NavLink to="/users">Users</NavLink>}
          <NavLink to="/settings">Settings</NavLink>
        </nav>
        <div className="user-box">
          <Link className="bell" to="/notifications">
            Alerts{unread > 0 && <span className="bell-count" aria-label={`${unread} unread`}>{unread}</span>}
          </Link>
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
