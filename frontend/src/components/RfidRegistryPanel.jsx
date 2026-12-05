import { useState, useEffect } from "react";
import API from "../api";

export default function RfidRegistryPanel({ canManage = true, onLogUpdate }) {
  const [tags, setTags] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [msg, setMsg] = useState({ type: "", text: "" });
  const [form, setForm] = useState({
    tag_uid: "",
    owner_name: "",
    vehicle_number: "",
    role_label: "Resident",
    flat_or_dept: "",
  });

  const fetchTags = async () => {
    setLoading(true);
    try {
      const res = await API.get("/api/rfid/tags");
      setTags(Array.isArray(res.data) ? res.data : []);
    } catch {
      setMsg({ type: "error", text: "Failed to load RFID registry" });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTags();
  }, []);

  const handleRegister = async (e) => {
    e.preventDefault();
    setMsg({ type: "", text: "" });
    try {
      await API.post("/api/rfid/tags", form);
      setMsg({ type: "success", text: `RFID tag ${form.tag_uid.toUpperCase()} registered for ${form.vehicle_number.toUpperCase()}` });
      setForm({ tag_uid: "", owner_name: "", vehicle_number: "", role_label: "Resident", flat_or_dept: "" });
      fetchTags();
    } catch (err) {
      setMsg({ type: "error", text: err.response?.data?.detail || err.message || "Failed to register RFID tag" });
    }
  };

  const handleRevokeToggle = async (tag) => {
    const revoke = tag.is_active;
    let reason = "";
    if (revoke) {
      reason = window.prompt(`Reason for revoking RFID access for ${tag.owner_name} (${tag.tag_uid}):`, "Access Revoked by Admin");
      if (reason === null) return;
    }
    try {
      await API.post(`/api/rfid/tags/${tag.id}/revoke`, { revoke, reason });
      setMsg({
        type: "success",
        text: revoke ? `Access revoked for ${tag.tag_uid}` : `Access restored for ${tag.tag_uid}`,
      });
      fetchTags();
    } catch (err) {
      setMsg({ type: "error", text: err.response?.data?.detail || "Failed to update RFID access" });
    }
  };

  const handleDelete = async (tag) => {
    if (!window.confirm(`Permanently remove RFID tag ${tag.tag_uid} (${tag.owner_name})?`)) return;
    try {
      await API.delete(`/api/rfid/tags/${tag.id}`);
      fetchTags();
    } catch {
      setMsg({ type: "error", text: "Failed to delete RFID tag" });
    }
  };

  const handleSimulateScan = async (tag) => {
    try {
      const res = await API.post("/api/rfid/verify", { tag_uid: tag.tag_uid });
      const d = res.data;
      setMsg({
        type: d.granted ? "success" : "error",
        text: d.granted
          ? `Servo 1 OPENED: ${d.message}`
          : `ACCESS DENIED (Servo Closed): ${d.message}`,
      });
      fetchTags();
      if (onLogUpdate) onLogUpdate();
    } catch (err) {
      setMsg({ type: "error", text: err.response?.data?.detail || "RFID verification failed" });
    }
  };

  const filtered = tags.filter((t) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      (t.tag_uid || "").toLowerCase().includes(q) ||
      (t.owner_name || "").toLowerCase().includes(q) ||
      (t.vehicle_number || "").toLowerCase().includes(q) ||
      (t.role_label || "").toLowerCase().includes(q)
    );
  });

  return (
    <div className="dashboard-card" style={{ padding: "1.25rem" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "12px", marginBottom: "1rem" }}>
        <div>
          <h3 style={{ margin: 0 }}>Pre-Registered RFID Tag Registry</h3>
          <p className="text-muted" style={{ margin: "4px 0 0", fontSize: "0.85rem" }}>
            Dedicated list for pre-registered RFID tag holders (separate from visitor passes &amp; general users).
          </p>
        </div>
        <input
          type="text"
          className="form-control"
          style={{ maxWidth: "260px" }}
          placeholder="Search UID, owner, or plate..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {msg.text && (
        <div className={`alert ${msg.type === "error" ? "alert-danger" : "alert-success"}`} style={{ marginBottom: "1rem" }}>
          {msg.text}
        </div>
      )}

      {canManage && (
        <form onSubmit={handleRegister} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: "10px", marginBottom: "1.25rem", padding: "12px", borderRadius: "10px", border: "1px solid var(--border-color, #e5e7eb)" }}>
          <input
            className="form-control"
            placeholder="Tag UID (e.g. A1B2C3D4) *"
            value={form.tag_uid}
            onChange={(e) => setForm({ ...form, tag_uid: e.target.value.toUpperCase() })}
            required
          />
          <input
            className="form-control"
            placeholder="Owner Full Name *"
            value={form.owner_name}
            onChange={(e) => setForm({ ...form, owner_name: e.target.value })}
            required
          />
          <input
            className="form-control"
            placeholder="Vehicle Plate (e.g. TN01AB1234) *"
            value={form.vehicle_number}
            onChange={(e) => setForm({ ...form, vehicle_number: e.target.value.toUpperCase() })}
            required
          />
          <select
            className="form-control"
            value={form.role_label}
            onChange={(e) => setForm({ ...form, role_label: e.target.value })}
          >
            <option value="Resident">Resident</option>
            <option value="Faculty">Faculty</option>
            <option value="Staff">Staff</option>
            <option value="VIP">VIP</option>
          </select>
          <input
            className="form-control"
            placeholder="Flat / Dept (optional)"
            value={form.flat_or_dept}
            onChange={(e) => setForm({ ...form, flat_or_dept: e.target.value })}
          />
          <button type="submit" className="btn btn-primary">
            + Register RFID Tag
          </button>
        </form>
      )}

      {loading ? (
        <p className="text-muted">Loading RFID registry...</p>
      ) : filtered.length === 0 ? (
        <p className="text-muted">No RFID tags registered yet.</p>
      ) : (
        <div className="table-responsive">
          <table className="data-table">
            <thead>
              <tr>
                <th>Tag UID</th>
                <th>Owner</th>
                <th>Vehicle</th>
                <th>Category</th>
                <th>Campus Status</th>
                <th>Access</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((tag) => (
                <tr key={tag.id}>
                  <td><code>{tag.tag_uid}</code></td>
                  <td>
                    <strong>{tag.owner_name}</strong>
                    {tag.flat_or_dept && <div className="text-muted" style={{ fontSize: "0.78rem" }}>{tag.flat_or_dept}</div>}
                  </td>
                  <td><span className="plate-chip">{tag.vehicle_number}</span></td>
                  <td>{tag.role_label}</td>
                  <td>
                    <span className={`badge ${tag.last_status === "inside" ? "badge-approved" : "badge-not_inside"}`}>
                      {tag.last_status === "inside" ? "INSIDE" : "OUTSIDE"}
                    </span>
                  </td>
                  <td>
                    {tag.is_active ? (
                      <span className="badge badge-approved">ACTIVE</span>
                    ) : (
                      <span className="badge badge-expired" title={tag.revoked_reason || "Revoked"}>REVOKED</span>
                    )}
                  </td>
                  <td style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className="btn btn-sm btn-outline"
                      onClick={() => handleSimulateScan(tag)}
                      title="Simulate Pico RFID scan"
                    >
                      Test Scan
                    </button>
                    {canManage && (
                      <>
                        <button
                          type="button"
                          className={`btn btn-sm ${tag.is_active ? "btn-danger" : "btn-primary"}`}
                          onClick={() => handleRevokeToggle(tag)}
                        >
                          {tag.is_active ? "Revoke" : "Restore"}
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-outline"
                          onClick={() => handleDelete(tag)}
                        >
                          Delete
                        </button>
                      </>
                    )}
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
