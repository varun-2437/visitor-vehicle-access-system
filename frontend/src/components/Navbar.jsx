import { useState, useEffect, useRef } from "react";
import { Link, useNavigate, useLocation } from "react-router-dom";
import ThemeToggle from "./ThemeToggle";
import LiveClock from "./LiveClock";
import OfflineBanner from "./OfflineBanner";
import vmsLogo from "../assets/vms_logo.svg";
import API, { resolveApiBaseUrl } from "../api";
import { getStoredUser, clearStoredSession } from "../utils/authStorage";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "../supabaseConfig";
import {
  getBackendServiceConfig,
  getPlateReaderServiceConfig,
  fetchSharedServiceSettings,
  saveBackendServiceConfig,
  savePlateReaderServiceConfig,
} from "../utils/serviceConfig";

async function fetchWithTimeout(url, options = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export default function Navbar() {
  const navigate = useNavigate();
  const location = useLocation();
  const user = getStoredUser();
  const [dbActive, setDbActive] = useState(null);
  const [backendActive, setBackendActive] = useState(null);
  const [ec2Info, setEc2Info] = useState({ reachable: null, latencyMs: null, configured: true });
  const [hfInfo, setHfInfo] = useState({ reachable: null, latencyMs: null, configured: true });
  const [localAnprActive, setLocalAnprActive] = useState(false);
  const [activeEngine, setActiveEngine] = useState("checking");
  const [picoActive, setPicoActive] = useState(null);
  const [lastChecked, setLastChecked] = useState("");
  const [statusOpen, setStatusOpen] = useState(false);
  const [checkingAll, setCheckingAll] = useState(false);
  const checkingRef = useRef(false);
  const dropdownRef = useRef(null);
  const isVercel = typeof window !== "undefined" && window.location.hostname.includes("vercel.app");
  const [showPwdModal, setShowPwdModal] = useState(false);
  const [pwdForm, setPwdForm] = useState({ current: "", next: "", confirm: "" });
  const [pwdStatus, setPwdStatus] = useState({ type: "", text: "" });
  const [pwdSaving, setPwdSaving] = useState(false);

  const canAutoPollHardware = user?.role === "admin" || user?.role === "guard";

  const checkAllServices = async (wake = false, dbOnly = false) => {
    if (checkingRef.current && !wake) return;
    checkingRef.current = true;
    setCheckingAll(true);
    const base = resolveApiBaseUrl();
    const netTimeout = wake ? 14000 : 8000;

    const dbPromise = fetchWithTimeout(
      `${SUPABASE_URL}/rest/v1/rpc/vvas_api_get_stats`,
      {
        method: "POST",
        headers: {
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
          "Content-Type": "application/json",
        },
        body: "{}",
      },
      6000
    )
      .then((res) => setDbActive(res.ok))
      .catch(() => setDbActive(false));

    if (dbOnly) {
      await Promise.allSettled([dbPromise]);
      setLastChecked(
        new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })
      );
      checkingRef.current = false;
      setCheckingAll(false);
      return;
    }

    const plateCfg = getPlateReaderServiceConfig();
    const plateHeaders = {};
    if (plateCfg.mode && plateCfg.mode !== "auto") {
      plateHeaders["X-Plate-Reader-Mode"] = plateCfg.mode;
      if (plateCfg.url) plateHeaders["X-Plate-Reader-Url"] = plateCfg.url;
    }

    const backendPromise = fetchWithTimeout(
      `${base}/api/anpr/network-info?include_qr=false${wake ? "&wake=true" : ""}`,
      { headers: plateHeaders },
      netTimeout
    )
      .then(async (res) => {
        setBackendActive(res.ok);
        if (res.ok) {
          const data = await res.json().catch(() => ({}));
          const ec2Up = Boolean(data.ec2_reachable);
          const hfUp = Boolean(data.hf_reachable);
          setEc2Info({
            reachable: ec2Up,
            latencyMs: data.ec2_latency_ms ?? null,
            configured: data.ec2_configured ?? true,
          });
          setHfInfo({
            reachable: hfUp,
            latencyMs: data.hf_latency_ms ?? null,
            configured: data.hf_configured ?? true,
          });

          let localUp = false;
          if (!ec2Up && !hfUp && typeof window !== "undefined" && ["localhost", "127.0.0.1"].includes(window.location.hostname)) {
            localUp = await fetchWithTimeout("http://127.0.0.1:7860/", { method: "GET" }, 1800)
              .then((r) => r.ok)
              .catch(() => false);
          }
          setLocalAnprActive(localUp);
          setActiveEngine(ec2Up ? "ec2" : hfUp ? "hf_fallback" : localUp ? "local" : "none");
        } else {
          setEc2Info({ reachable: false, latencyMs: null, configured: true });
          setHfInfo({ reachable: false, latencyMs: null, configured: true });
          setLocalAnprActive(false);
          setActiveEngine("none");
        }
      })
      .catch(() => {
        setBackendActive(false);
        setEc2Info({ reachable: false, latencyMs: null, configured: true });
        setHfInfo({ reachable: false, latencyMs: null, configured: true });
        setLocalAnprActive(false);
        setActiveEngine("none");
      });

    const isVercelBase = base.includes("vercel.app") || (isVercel && base === window.location.origin);
    const picoPromise = isVercelBase
      ? Promise.resolve().then(() => setPicoActive(false))
      : fetchWithTimeout(`${base}/api/anpr/ultrasonic-status`, {}, 5000)
          .then(async (res) => {
            if (!res.ok) return setPicoActive(false);
            const data = await res.json().catch(() => ({}));
            const bridgeAlive =
              data.bridge_seconds_ago !== null &&
              data.bridge_seconds_ago !== undefined &&
              data.bridge_seconds_ago <= 35;
            const ultraAlive =
              data.seconds_ago !== null &&
              data.seconds_ago !== undefined &&
              data.seconds_ago <= 35;
            setPicoActive(Boolean(data.bridge_connected) || bridgeAlive || ultraAlive);
          })
          .catch(() => setPicoActive(false));

    await Promise.allSettled([dbPromise, backendPromise, picoPromise]);
    setLastChecked(
      new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })
    );
    checkingRef.current = false;
    setCheckingAll(false);
  };

  useEffect(() => {
    const runCheck = () => {
      if (document.hidden) return;
      checkAllServices(false, !canAutoPollHardware);
    };
    runCheck();
    fetchSharedServiceSettings().then((shared) => {
      if (!shared) return;
      const curB = getBackendServiceConfig();
      const curP = getPlateReaderServiceConfig();
      const bMode = shared.backend_mode === "railway" ? "auto" : (shared.backend_mode || "auto");
      const bUrl = (shared.backend_url || "").includes("up.railway.app") ? "" : (shared.backend_url || "");
      const pMode = shared.plate_reader_mode || "auto";
      const pUrl = shared.plate_reader_url || "";
      if (curB.mode !== bMode || curB.url !== bUrl) {
        saveBackendServiceConfig(bMode, bUrl, bUrl);
      }
      if (curP.mode !== pMode || curP.url !== pUrl) {
        savePlateReaderServiceConfig(pMode, pUrl, pUrl);
      }
    });
    const onConfigUpdate = () => checkAllServices(false, false);
    const onVis = () => {
      if (!document.hidden) runCheck();
    };
    window.addEventListener("vvas:service-config-updated", onConfigUpdate);
    document.addEventListener("visibilitychange", onVis);
    const t = setInterval(runCheck, 15000);
    return () => {
      window.removeEventListener("vvas:service-config-updated", onConfigUpdate);
      document.removeEventListener("visibilitychange", onVis);
      clearInterval(t);
    };
  }, [canAutoPollHardware]);

  useEffect(() => {
    if (!statusOpen) return;
    const handleOutside = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setStatusOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [statusOpen]);

  const handleLogout = () => {
    if (window.confirm("Are you sure you want to log out?")) {
      clearStoredSession();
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
          const ec2OrLocalUp = ec2Info.reachable === true || localAnprActive;
          const anyAnprUp = ec2OrLocalUp || hfInfo.reachable === true;
          const backendCfg = getBackendServiceConfig();
          const backendUrlLower = (backendCfg.url || resolveApiBaseUrl() || "").toLowerCase();
          const backendLabel = backendUrlLower.includes("api.fluffywoofminion.shop")
            ? "AWS EC2"
            : backendUrlLower.includes("192.168.") || backendUrlLower.includes("localhost") || backendUrlLower.includes("127.0.0.1")
            ? "Local Mac"
            : "Vercel Serverless";
          const services = [
            {
              name: "Supabase DB",
              state: dbActive,
              tone: dbActive === true ? "green" : dbActive === null ? "muted" : "red",
              text: dbActive === true ? "Active" : dbActive === null ? "Checking..." : "Offline",
            },
            {
              name: "Vercel Frontend",
              state: true,
              tone: isVercel ? "green" : "amber",
              text: isVercel ? "Active" : "Local Dev",
            },
            {
              name: `Backend (${backendLabel})`,
              state: backendActive,
              tone: backendActive === true ? "green" : backendActive === null ? "muted" : "red",
              text: backendActive === true ? "Active" : backendActive === null ? "Checking..." : "Offline",
            },
            {
              name: "ANPR Primary (AWS EC2)",
              state: ec2OrLocalUp,
              tone: ec2OrLocalUp
                ? "green"
                : ec2Info.reachable === null
                ? "muted"
                : hfInfo.reachable
                ? "amber"
                : "red",
              text: ec2Info.reachable === true
                ? `Active${ec2Info.latencyMs != null ? ` (${ec2Info.latencyMs}ms)` : ""}`
                : localAnprActive
                ? "Local (:7860)"
                : ec2Info.reachable === null
                ? "Checking..."
                : "Paused / Off",
            },
            {
              name: "ANPR Backup (HF Space)",
              state: hfInfo.reachable,
              tone: hfInfo.reachable === true ? "green" : hfInfo.reachable === null ? "muted" : "red",
              text: hfInfo.reachable === true
                ? `${ec2Info.reachable ? "Standby" : "Active Fallback"}${hfInfo.latencyMs != null ? ` (${hfInfo.latencyMs}ms)` : ""}`
                : hfInfo.reachable === null
                ? "Checking..."
                : "Sleeping / Offline",
            },
            {
              name: "Pico Hardware Bridge",
              state: picoActive,
              tone: picoActive === true ? "green" : picoActive === null ? "muted" : "amber",
              text: picoActive === true ? "Connected" : picoActive === null ? "Checking..." : "Idle / Disconnected",
            },
          ];
          const onlineCount = services.filter((s) => s.state === true).length;
          const totalCount = services.length;
          const coreCloudReady = dbActive === true && backendActive === true && anyAnprUp;
          const pillTone = onlineCount === totalCount && coreCloudReady
            ? "green"
            : coreCloudReady
            ? "amber"
            : dbActive || backendActive
            ? "amber"
            : "red";
          const pillBg =
            pillTone === "green"
              ? "rgba(16,185,129,0.12)"
              : pillTone === "amber"
              ? "rgba(245,158,11,0.12)"
              : "rgba(239,68,68,0.12)";
          const pillColor =
            pillTone === "green" ? "#059669" : pillTone === "amber" ? "#d97706" : "#dc2626";
          const pillBorder =
            pillTone === "green"
              ? "rgba(16,185,129,0.3)"
              : pillTone === "amber"
              ? "rgba(245,158,11,0.3)"
              : "rgba(239,68,68,0.3)";
          const engineSummary =
            activeEngine === "ec2"
              ? "Active Engine: AWS EC2"
              : activeEngine === "hf_fallback"
              ? "Active Engine: HF Backup (EC2 Off)"
              : activeEngine === "local"
              ? "Active Engine: Local Mac (:7860)"
              : activeEngine === "checking"
              ? "Checking cloud engines..."
              : "No cloud ANPR engine reachable";

          return (
            <div ref={dropdownRef} style={{ position: "relative" }}>
              <button
                type="button"
                onClick={() => {
                  setStatusOpen((v) => {
                    const next = !v;
                    if (next && !canAutoPollHardware) checkAllServices(false, false);
                    return next;
                  });
                }}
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
                  whiteSpace: "nowrap",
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
                    minWidth: "305px",
                    background: "var(--bg-card, #ffffff)",
                    border: "1px solid var(--border, #e2e8f0)",
                    borderRadius: "12px",
                    boxShadow: "0 12px 28px rgba(15, 23, 42, 0.14)",
                    padding: "12px",
                    zIndex: 1000,
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "4px" }}>
                    <strong style={{ fontSize: "12.5px", color: "var(--text-primary, #0f172a)" }}>
                      System Health ({onlineCount}/{totalCount})
                    </strong>
                    <button
                      type="button"
                      onClick={() => checkAllServices(true)}
                      disabled={checkingAll}
                      className="btn btn-outline btn-sm"
                      style={{ fontSize: "11px", padding: "3px 8px" }}
                    >
                      {checkingAll ? "Waking..." : "Refresh / Wake"}
                    </button>
                  </div>
                  <div style={{ fontSize: "11px", color: "var(--text-muted, #64748b)", marginBottom: "8px", display: "flex", justifyContent: "space-between", gap: "8px" }}>
                    <span>{engineSummary}</span>
                    {lastChecked && <span>{lastChecked}</span>}
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                    {services.map((s) => {
                      const dotColor =
                        s.tone === "green"
                          ? "#10b981"
                          : s.tone === "amber"
                          ? "#d97706"
                          : s.tone === "red"
                          ? "#ef4444"
                          : "#64748b";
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
                            gap: "8px",
                          }}
                        >
                          <span style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontWeight: 600 }}>
                            <span style={{ color: dotColor }}>●</span> {s.name}
                          </span>
                          <span style={{ fontSize: "11px", fontWeight: 700, color: dotColor, whiteSpace: "nowrap" }}>
                            {checkingAll && s.state === null ? "Checking..." : s.text}
                          </span>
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
