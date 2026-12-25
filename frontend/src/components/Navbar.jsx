import { useState, useEffect } from "react";
import { Link, useNavigate, useLocation } from "react-router-dom";
import ThemeToggle from "./ThemeToggle";
import LiveClock from "./LiveClock";
import OfflineBanner from "./OfflineBanner";
import vmsLogo from "../assets/vms_logo.svg";
import API from "../api";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "../supabaseConfig";

export default function Navbar() {
  const navigate = useNavigate();
  const location = useLocation();
  const user = JSON.parse(localStorage.getItem("user") || "null");
  const [dbActive, setDbActive] = useState(null);
  const [backendActive, setBackendActive] = useState(null);
  const [anprActive, setAnprActive] = useState(null);
  const [picoActive, setPicoActive] = useState(null);
  const [statusOpen, setStatusOpen] = useState(false);
  const [checkingAll, setCheckingAll] = useState(false);
  const isVercel = typeof window !== "undefined" && window.location.hostname.includes("vercel.app");
  const [showPwdModal, setShowPwdModal] = useState(false);
  const [pwdForm, setPwdForm] = useState({ current: "", next: "", confirm: "" });
  const [pwdStatus, setPwdStatus] = useState({ type: "", text: "" });
  const [pwdSaving, setPwdSaving] = useState(false);

  const checkAllServices = async () => {
    setCheckingAll(true);
    const base = (import.meta.env.VITE_API_BASE_URL || "http://localhost:8000").replace(/\/+$/, "");

    const dbPromise = fetch(`${SUPABASE_URL}/rest/v1/rpc/vvas_api_get_stats`, {
      method: "POST",
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
        "Content-Type": "application/json",
      },
      body: "{}",
    })
      .then((res) => setDbActive(res.ok))
      .catch(() => setDbActive(false));

    const backendPromise = fetch(`${base}/api/anpr/network-info`)
      .then(async (res) => {
        setBackendActive(res.ok);
        if (res.ok) {
          const data = await res.json().catch(() => ({}));
          if (data.plate_reader_reachable) {
            setAnprActive(true);
          } else {
            // Check local plate-reader fallback if running on Mac/LAN
            fetch("http://127.0.0.1:7860/", { method: "GET" })
              .then((r) => setAnprActive(r.ok))
              .catch(() => setAnprActive(false));
          }
        } else {
          setAnprActive(false);
        }
      })
      .catch(() => {
        setBackendActive(false);
        setAnprActive(false);
      });

    const picoPromise = fetch(`${base}/api/anpr/ultrasonic-status`)
      .then(async (res) => {
        if (!res.ok) return setPicoActive(false);
        const data = await res.json().catch(() => ({}));
        const bridgeAlive = data.bridge_seconds_ago !== null && data.bridge_seconds_ago !== undefined && data.bridge_seconds_ago <= 35;
        const ultraAlive = data.seconds_ago !== null && data.seconds_ago !== undefined && data.seconds_ago <= 35;
        setPicoActive(bridgeAlive || ultraAlive);
      })
      .catch(() => setPicoActive(false));

    await Promise.allSettled([dbPromise, backendPromise, picoPromise]);
    setCheckingAll(false);
  };

  useEffect(() => {
    checkAllServices();
    const t = setInterval(checkAllServices, 20000);
    return () => clearInterval(t);
  }, []);

  const handleLogout = () => {
    if (window.confirm("Are you sure you want to log out?")) {
      localStorage.removeItem("token");
      localStorage.removeItem("user");
      navigate("/login");
    }
  };

  if (!user) return null;

  const roleHomeMap = {
    admin: "/admin",
    resident: "/parent",
    parent: "/parent",
    student: "/student",
    faculty: "/faculty",
    guard: "/guard",
  };

  const homePath = roleHomeMap[user.role] || "/admin";

  const roleLabel = {
    admin: "System Admin",
    resident: "Parent",
    parent: "Parent",
    student: "Student",
    faculty: "Faculty",
    guard: "Security Guard",
  };

  const pageTitleMap = {
    "/admin": "Admin Console",
    "/resident": "Parent Portal",
    "/parent": "Parent Portal",
    "/student": "Student Portal",
    "/permanent-vehicle": "Permanent Vehicle",
    "/faculty": "Faculty Portal",
    "/guard": "Gate Guard Terminal",
  };

  return (
    <>
      <OfflineBanner />
      <nav className="navbar">
      <div className="navbar-brand">
        <Link to={homePath} className="brand-logo-container" title="Visitor Management System">
          <img src={vmsLogo} alt="VMS Logo" className="brand-logo-img" />
        </Link>
        <div className="breadcrumb-container" style={{ borderLeft: "1px solid var(--border)", paddingLeft: "14px" }}>
          <Link to={homePath} className="breadcrumb-item">Home</Link>
          <span className="breadcrumb-separator">›</span>
          <span className="breadcrumb-item active">{pageTitleMap[location.pathname] || "Dashboard"}</span>
        </div>
      </div>

      <div className="navbar-center" style={{ display: "flex", alignItems: "center", gap: "10px", position: "relative" }}>
        <LiveClock />
        {(() => {
          const services = [
            { name: "Supabase DB", state: dbActive, activeText: "Active", offlineText: "Offline" },
            { name: "Vercel Frontend", state: isVercel ? true : null, activeText: "Active", offlineText: "Local" },
            { name: "Railway Backend", state: backendActive, activeText: "Active", offlineText: "Sleeping / Offline" },
            { name: "ANPR Model (YOLO11l + TrOCR)", state: anprActive, activeText: "Ready", offlineText: "Offline / Local Only" },
            { name: "Pico Hardware Bridge", state: picoActive, activeText: "Connected", offlineText: "Idle / Disconnected" },
          ];
          const onlineCount = services.filter((s) => s.state === true).length;
          const totalCount = services.length;
          const allGood = onlineCount === totalCount;
          const pillBg = allGood ? "rgba(16,185,129,0.12)" : onlineCount >= 2 ? "rgba(245,158,11,0.12)" : "rgba(239,68,68,0.12)";
          const pillColor = allGood ? "#059669" : onlineCount >= 2 ? "#d97706" : "#dc2626";
          const pillBorder = allGood ? "rgba(16,185,129,0.3)" : onlineCount >= 2 ? "rgba(245,158,11,0.3)" : "rgba(239,68,68,0.3)";

          return (
            <div style={{ position: "relative" }}>
              <button
                type="button"
                onClick={() => setStatusOpen((v) => !v)}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                  padding: "4px 11px",
                  borderRadius: "999px",
                  fontSize: "12px",
                  fontWeight: 700,
                  cursor: "pointer",
                  background: pillBg,
                  color: pillColor,
                  border: `1px solid ${pillBorder}`,
                }}
              >
                <span>● {onlineCount}/{totalCount} Online</span>
                <span style={{ fontSize: "10px" }}>{statusOpen ? "▲" : "▾"}</span>
              </button>

              {statusOpen && (
                <div
                  style={{
                    position: "absolute",
                    top: "calc(100% + 8px)",
                    right: 0,
                    minWidth: "270px",
                    background: "var(--bg-card, #ffffff)",
                    border: "1px solid var(--border, #e2e8f0)",
                    borderRadius: "12px",
                    boxShadow: "0 12px 28px rgba(15, 23, 42, 0.14)",
                    padding: "12px",
                    zIndex: 1000,
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" }}>
                    <strong style={{ fontSize: "12px", color: "var(--text-primary, #0f172a)" }}>
                      System Health ({onlineCount}/{totalCount})
                    </strong>
                    <button
                      type="button"
                      onClick={checkAllServices}
                      disabled={checkingAll}
                      className="btn btn-outline btn-sm"
                      style={{ fontSize: "11px", padding: "3px 8px" }}
                    >
                      {checkingAll ? "Waking..." : "↻ Refresh / Wake"}
                    </button>
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                    {services.map((s) => {
                      const dotColor = s.state === true ? "#10b981" : s.state === null ? "#64748b" : "#ef4444";
                      const label = s.state === true ? s.activeText : s.state === null ? (s.name === "Vercel Frontend" ? "Local" : "Checking...") : s.offlineText;
                      return (
                        <div
                          key={s.name}
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            fontSize: "12px",
                            padding: "5px 8px",
                            borderRadius: "8px",
                            background: "var(--bg-muted, rgba(148,163,184,0.08))",
                          }}
                        >
                          <span style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontWeight: 600 }}>
                            <span style={{ color: dotColor }}>●</span> {s.name}
                          </span>
                          <span style={{ fontSize: "11px", fontWeight: 700, color: dotColor }}>{label}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          );
        })()}
      </div>

      <div className="navbar-info">
        <ThemeToggle />
        <span className="navbar-user" style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
          <strong>{user.full_name}</strong> <span className={`badge badge-${user.role}`}>{user.role.toUpperCase()}</span>
        </span>
        <button
          className="btn btn-outline btn-sm"
          onClick={() => {
            setPwdForm({ current: "", next: "", confirm: "" });
            setPwdStatus({ type: "", text: "" });
            setShowPwdModal(true);
          }}
        >
          Change Password
        </button>
        <button className="btn btn-outline btn-sm" onClick={handleLogout}>
          Logout
        </button>
      </div>
    </nav>

    {showPwdModal && (
      <div
        style={{
          position: "fixed",
          inset: 0,
          background: "rgba(15, 23, 42, 0.55)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          zIndex: 9999,
          padding: "16px",
        }}
        onClick={() => setShowPwdModal(false)}
      >
        <div
          className="panel"
          style={{ width: "100%", maxWidth: "400px", margin: 0, padding: "22px" }}
          onClick={(e) => e.stopPropagation()}
        >
          <h3 style={{ marginTop: 0, marginBottom: "12px" }}>Change Account Password</h3>
          {pwdStatus.text && (
            <div className={`alert ${pwdStatus.type === "error" ? "alert-error" : "alert-success"}`}>
              {pwdStatus.text}
            </div>
          )}
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setPwdStatus({ type: "", text: "" });
              if (pwdForm.next.length < 6) {
                setPwdStatus({ type: "error", text: "New password must be at least 6 characters." });
                return;
              }
              if (pwdForm.next !== pwdForm.confirm) {
                setPwdStatus({ type: "error", text: "New passwords do not match." });
                return;
              }
              setPwdSaving(true);
              try {
                await API.put("/api/auth/change-password", {
                  current_password: pwdForm.current,
                  new_password: pwdForm.next,
                });
                setPwdStatus({ type: "success", text: "Password updated successfully!" });
                setTimeout(() => setShowPwdModal(false), 1000);
              } catch (err) {
                setPwdStatus({
                  type: "error",
                  text: err.response?.data?.detail || "Failed to update password.",
                });
              } finally {
                setPwdSaving(false);
              }
            }}
          >
            <div className="form-group">
              <label>Current Password</label>
              <input
                type="password"
                value={pwdForm.current}
                onChange={(e) => setPwdForm({ ...pwdForm, current: e.target.value })}
                required
              />
            </div>
            <div className="form-group">
              <label>New Password (min 6 chars)</label>
              <input
                type="password"
                value={pwdForm.next}
                onChange={(e) => setPwdForm({ ...pwdForm, next: e.target.value })}
                required
              />
            </div>
            <div className="form-group">
              <label>Confirm New Password</label>
              <input
                type="password"
                value={pwdForm.confirm}
                onChange={(e) => setPwdForm({ ...pwdForm, confirm: e.target.value })}
                required
              />
            </div>
            <div style={{ display: "flex", gap: "8px", justifyContent: "flex-end", marginTop: "14px" }}>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => setShowPwdModal(false)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary btn-sm" disabled={pwdSaving}>
                {pwdSaving ? "Saving..." : "Update Password"}
              </button>
            </div>
          </form>
        </div>
      </div>
    )}
  </>
  );
}
