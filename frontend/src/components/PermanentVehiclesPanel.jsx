import { useState, useEffect, useMemo } from "react";
import API from "../api";

const SHORT_DATE_FORMATTER = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric" });

export default function PermanentVehiclesPanel({ isAdmin = false, onChanged, setToast }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [roleFilter, setRoleFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState(null);

  const load = async () => {
    setLoading(true);
    try {
      const res = await API.get("/api/permanent-vehicles", {
        params: roleFilter === "all" ? {} : { role: roleFilter },
      });
      setItems(Array.isArray(res.data) ? res.data : []);
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [roleFilter]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) =>
        (i.vehicle_number || "").toLowerCase().includes(q) ||
        (i.owner_name || "").toLowerCase().includes(q) ||
        (i.student_or_dept || "").toLowerCase().includes(q) ||
        (i.rfid_tag_uid || "").toLowerCase().includes(q)
    );
  }, [items, search]);

  const notify = (message, type = "success") => {
    if (setToast) setToast({ message, type });
  };

  const handleVerify = async (row, status) => {
    let reason = null;
    if (status === "rejected" || status === "revoked") {
      reason = window.prompt(`Reason to ${status} ${row.vehicle_number}?`, "") || `Marked ${status} by ${isAdmin ? "Admin" : "Guard"}`;
    }
    setBusyId(row.id);
    try {
      await API.post(`/api/permanent-vehicles/${row.id}/verify`, { status, reason });
      notify(`${row.vehicle_number} marked as ${status.toUpperCase()}.`);
      await load();
      onChanged?.();
    } catch (err) {
      notify(err.response?.data?.detail || "Failed to update verification status.", "error");
    } finally {
      setBusyId(null);
    }
  };

  const handleLogAccess = async (row) => {
    setBusyId(row.id);
    try {
      const res = await API.post(`/api/permanent-vehicles/${row.id}/log-access`, {
        action: null,
        access_method: "anpr",
      });
      notify(res.data?.message || `Logged access for ${row.vehicle_number}.`);
      await load();
      onChanged?.();
    } catch (err) {
      notify(err.response?.data?.detail || "Failed to log access.", "error");
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (row) => {
    if (!window.confirm(`Delete permanent vehicle ${row.vehicle_number} for ${row.owner_name}?`)) return;
    setBusyId(row.id);
    try {
      await API.delete(`/api/permanent-vehicles/${row.id}`);
      notify(`Removed ${row.vehicle_number}.`);
      await load();
      onChanged?.();
    } catch (err) {
      notify(err.response?.data?.detail || "Failed to delete record.", "error");
    } finally {
      setBusyId(null);
    }
  };

  const formatDate = (iso) => {
    if (!iso) return "—";
    return SHORT_DATE_FORMATTER.format(new Date(iso));
  };

  return (
    <div className="panel">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap", marginBottom: "14px" }}>
        <div>
          <h3 style={{ margin: 0 }}>Permanent Vehicles (Parent &amp; Faculty)</h3>
          <p style={{ margin: "4px 0 0", fontSize: "0.84rem", color: "var(--text-muted)" }}>
            Verify permanent registrations (6m–4y). Verified plates auto-match in ANPR with no visitor details needed.
          </p>
        </div>
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
          {["all", "parent", "faculty"].map((r) => (
            <button
              key={r}
              type="button"
              className={`btn btn-sm ${roleFilter === r ? "btn-primary" : "btn-outline"}`}
              onClick={() => setRoleFilter(r)}
            >
              {r === "all" ? "All" : r === "parent" ? "Parents" : "Faculty"}
            </button>
          ))}
          <input
            type="text"
            placeholder="Search plate, owner, RFID..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{
              minWidth: "200px",
              padding: "7px 12px",
              borderRadius: "var(--radius)",
              border: "1px solid var(--border)",
              background: "var(--bg-input)",
              color: "var(--text)",
              fontSize: "0.85rem",
            }}
          />
          <button type="button" className="btn btn-outline btn-sm" onClick={load}>Refresh</button>
        </div>
      </div>

      {loading ? (
        <p style={{ color: "var(--text-muted)" }}>Loading permanent vehicles...</p>
      ) : filtered.length === 0 ? (
        <p style={{ color: "var(--text-muted)" }}>No permanent vehicle registrations found.</p>
      ) : (
        <div className="table-responsive">
          <table className="data-table">
            <thead>
              <tr>
                <th>Plate</th>
                <th>Role</th>
                <th>Owner</th>
                <th>Student / Dept</th>
                <th>DL / RC / Plate</th>
                <th>RFID Fallback</th>
                <th>Validity</th>
                <th>Verification</th>
                <th>Campus</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((row) => (
                <tr key={row.id}>
                  <td style={{ fontWeight: 800, letterSpacing: "0.03em" }}>{row.vehicle_number}</td>
                  <td>
                    <span className="badge" style={{
                      background: row.owner_role === "faculty" ? "rgba(99,102,241,0.12)" : "rgba(14,165,233,0.12)",
                      color: row.owner_role === "faculty" ? "#4f46e5" : "#0284c7",
                    }}>
                      {row.owner_role === "faculty" ? "FACULTY" : "PARENT"}
                    </span>
                  </td>
                  <td>{row.owner_name}</td>
                  <td>{row.student_or_dept || row.flat_number || "—"}</td>
                  <td style={{ fontSize: "0.78rem", lineHeight: 1.35 }}>
                    <div><strong>DL:</strong> {row.driver_license_number || "—"}</div>
                    <div><strong>RC:</strong> {row.rc_book_number || "—"}</div>
                    {row.plate_image_url ? (
                      <a
                        href={row.plate_image_url}
                        target="_blank"
                        rel="noreferrer"
                        style={{ color: "var(--primary)", fontWeight: 600, display: "inline-flex", alignItems: "center", gap: "4px", marginTop: "2px" }}
                      >
                        <img
                          src={row.plate_image_url}
                          alt="Plate"
                          loading="lazy"
                          decoding="async"
                          style={{ width: "36px", height: "22px", objectFit: "cover", borderRadius: "4px", border: "1px solid var(--border)" }}
                        />
                        View
                      </a>
                    ) : (
                      <span style={{ color: "var(--text-muted)" }}>No photo</span>
                    )}
                  </td>
                  <td>{row.rfid_tag_uid || <span style={{ color: "var(--text-muted)" }}>—</span>}</td>
                  <td style={{ fontSize: "0.82rem" }}>
                    {row.validity_months} mo<br />
                    <span style={{ color: row.is_expired ? "#dc2626" : "var(--text-muted)" }}>
                      until {formatDate(row.valid_until)}
                    </span>
                  </td>
                  <td>
                    <span className="badge" style={{
                      background: row.is_valid
                        ? "rgba(16,185,129,0.12)"
                        : row.verification_status === "pending"
                          ? "rgba(245,158,11,0.12)"
                          : "rgba(239,68,68,0.12)",
                      color: row.is_valid
                        ? "#059669"
                        : row.verification_status === "pending"
                          ? "#d97706"
                          : "#dc2626",
                    }}>
                      {row.is_expired ? "EXPIRED" : row.verification_status.toUpperCase()}
                    </span>
                  </td>
                  <td>
                    <span className="badge" style={{
                      background: row.last_status === "inside" ? "rgba(16,185,129,0.12)" : "rgba(100,116,139,0.12)",
                      color: row.last_status === "inside" ? "#059669" : "#64748b",
                    }}>
                      {row.last_status === "inside" ? "INSIDE" : "OUTSIDE"}
                    </span>
                  </td>
                  <td>
                    <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                      {row.verification_status !== "verified" && (
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={busyId === row.id}
                          onClick={() => handleVerify(row, "verified")}
                        >
                          Verify
                        </button>
                      )}
                      {row.is_valid && (
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          disabled={busyId === row.id}
                          onClick={() => handleLogAccess(row)}
                        >
                          Log {row.next_action === "exit" ? "EXIT" : "ENTRY"}
                        </button>
                      )}
                      {row.verification_status === "verified" && (
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          style={{ color: "#dc2626" }}
                          disabled={busyId === row.id}
                          onClick={() => handleVerify(row, "revoked")}
                        >
                          Revoke
                        </button>
                      )}
                      {row.verification_status === "pending" && (
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          style={{ color: "#dc2626" }}
                          disabled={busyId === row.id}
                          onClick={() => handleVerify(row, "rejected")}
                        >
                          Reject
                        </button>
                      )}
                      {isAdmin && (
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          style={{ color: "#dc2626" }}
                          disabled={busyId === row.id}
                          onClick={() => handleDelete(row)}
                        >
                          Delete
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
