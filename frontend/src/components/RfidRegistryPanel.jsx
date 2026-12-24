import { useState, useEffect } from "react";
import API from "../api";

export default function RfidRegistryPanel({ canManage = true, onLogUpdate }) {
  const [tags, setTags] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [msg, setMsg] = useState({ type: "", text: "" });
  const [hwBusy, setHwBusy] = useState(false);
  const [writeText, setWriteText] = useState("");
  const [lastRead, setLastRead] = useState(null);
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

  const runHardwareJob = async (command, payloadText = "") => {
    setHwBusy(true);
    setMsg({
      type: "success",
      text:
        command === "read"
          ? "Tap an RFID card on the Pico RC522 reader within 15 seconds..."
          : `Tap an RFID card on the Pico RC522 reader to write '${payloadText}'...`,
    });
    try {
      const created = await API.post("/api/rfid/jobs", {
        command,
        payload_text: payloadText,
        block_addr: 4,
      });
      const jobId = created.data?.id;
      for (let i = 0; i < 16; i++) {
        await new Promise((r) => setTimeout(r, 1200));
        const poll = await API.get(`/api/rfid/jobs/${jobId}`);
        const job = poll.data;
        if (job?.status === "completed") {
          setLastRead(job);
          if (command === "read" && job.result_uid) {
            setForm((f) => ({
              ...f,
              tag_uid: job.result_uid,
              vehicle_number: f.vehicle_number || (job.result_data || "").toUpperCase(),
            }));
          }
          setMsg({
            type: "success",
            text: `Pico Hardware: ${job.message} (UID: ${job.result_uid}${job.result_data ? ` • Data: ${job.result_data}` : ""})`,
          });
          setHwBusy(false);
          return;
        }
        if (job?.status === "failed") {
          setMsg({ type: "error", text: job.message || "Hardware job failed/timed out" });
          setHwBusy(false);
          return;
        }
      }
      setMsg({ type: "error", text: "Timed out waiting for Pico W response. Ensure Pico main.py is running." });
    } catch (err) {
      setMsg({ type: "error", text: err.response?.data?.detail || err.message || "Failed to send hardware job" });
    } finally {
      setHwBusy(false);
    }
  };

  const handleAddOrUpdate = async (e) => {
    e.preventDefault();
    setMsg({ type: "", text: "" });
    try {
      await API.post("/api/rfid/tags", form);
      setMsg({
        type: "success",
        text: `RFID tag ${form.tag_uid.toUpperCase()} added/updated for ${form.vehicle_number.toUpperCase()} (Tap-to-Enter active)`,
      });
      setForm({ tag_uid: "", owner_name: "", vehicle_number: "", role_label: "Resident", flat_or_dept: "" });
      fetchTags();
    } catch (err) {
      setMsg({ type: "error", text: err.response?.data?.detail || err.message || "Failed to save RFID tag" });
    }
  };

  const handleRewriteTag = async (tag) => {
    const newPlate = window.prompt(
      `Rewrite Vehicle Plate / Data (max 16 chars) for ${tag.owner_name} (${tag.tag_uid}):`,
      tag.vehicle_number
    );
    if (!newPlate || !newPlate.trim()) return;
    const cleanPlate = newPlate.trim().toUpperCase().slice(0, 16);
    try {
      await API.post("/api/rfid/tags", {
        tag_uid: tag.tag_uid,
        owner_name: tag.owner_name,
        vehicle_number: cleanPlate,
        role_label: tag.role_label,
        flat_or_dept: tag.flat_or_dept || "",
      });
      fetchTags();
      const alsoPhysical = window.confirm(
        `Database updated to ${cleanPlate}.\n\nAlso rewrite '${cleanPlate}' onto the physical RFID card Block 4 via Pico W?`
      );
      if (alsoPhysical) {
        await runHardwareJob("write", cleanPlate);
      } else {
        setMsg({ type: "success", text: `Updated ${tag.tag_uid} to ${cleanPlate}` });
      }
    } catch (err) {
      setMsg({ type: "error", text: err.response?.data?.detail || "Failed to rewrite RFID tag" });
    }
  };

  const handleAccessToggle = async (tag) => {
    const revoke = tag.is_active;
    let reason = "";
    if (revoke) {
      reason = window.prompt(
        `Reason for removing RFID access for ${tag.owner_name} (${tag.tag_uid}):`,
        "Access Removed by Admin"
      );
      if (reason === null) return;
    }
    try {
      await API.post(`/api/rfid/tags/${tag.id}/revoke`, { revoke, reason });
      setMsg({
        type: "success",
        text: revoke ? `Access removed for ${tag.tag_uid}` : `Access granted for ${tag.tag_uid}`,
      });
      fetchTags();
    } catch (err) {
      setMsg({ type: "error", text: err.response?.data?.detail || "Failed to update RFID access" });
    }
  };

  const handleRemoveRfid = async (tag) => {
    if (!window.confirm(`Remove RFID tag ${tag.tag_uid} (${tag.owner_name}) permanently?`)) return;
    try {
      await API.delete(`/api/rfid/tags/${tag.id}`);
      setMsg({ type: "success", text: `Removed RFID tag ${tag.tag_uid}` });
      fetchTags();
    } catch {
      setMsg({ type: "error", text: "Failed to remove RFID tag" });
    }
  };

  const handleSimulateTap = async (tag) => {
    try {
      const res = await API.post("/api/rfid/verify", { tag_uid: tag.tag_uid });
      const d = res.data;
      setMsg({
        type: d.granted ? "success" : "error",
        text: d.granted
          ? `TAP ENTRY/EXIT LOGGED (Servo 1 OPEN): ${d.message}`
          : `ACCESS DENIED (Servo Closed): ${d.message}`,
      });
      fetchTags();
      if (onLogUpdate) onLogUpdate();
    } catch (err) {
      setMsg({ type: "error", text: err.response?.data?.detail || "RFID tap verification failed" });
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
    <div className="panel">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "12px", marginBottom: "1rem" }}>
        <div>
          <h3 style={{ margin: 0 }}>Pre-Registered RFID Registry (Tap-to-Enter)</h3>
          <p className="text-muted" style={{ margin: "4px 0 0", fontSize: "0.85rem" }}>
            Registered &amp; active RFID holders tap once at the gate for instant entry/exit logging.
          </p>
        </div>
        <input
          type="text"
          style={{
            maxWidth: "260px",
            width: "100%",
            padding: "8px 12px",
            borderRadius: "var(--radius)",
            border: "1px solid var(--border)",
            background: "var(--bg-input)",
            color: "var(--text)",
            fontSize: "0.875rem",
          }}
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
        <>
          {/* Physical Card Read & Write / Rewrite Bar (via Pico W) */}
          <div style={{ display: "flex", flexWrap: "wrap", gap: "10px", alignItems: "center", marginBottom: "1rem", padding: "12px", borderRadius: "var(--radius)", background: "var(--bg-input)", border: "1px solid var(--border)" }}>
            <strong style={{ fontSize: "0.85rem" }}>Physical Card Read / Write (Pico RC522):</strong>
            <button
              type="button"
              className="btn btn-outline btn-sm"
              disabled={hwBusy}
              onClick={() => runHardwareJob("read")}
            >
              {hwBusy ? "Waiting for tap..." : "Read Physical Card"}
            </button>
            <input
              style={{ maxWidth: "200px", padding: "7px 10px", borderRadius: "var(--radius)", border: "1px solid var(--border)", background: "var(--bg-card)", color: "var(--text)", fontSize: "0.85rem" }}
              maxLength={16}
              placeholder="Data to write (max 16 chars)"
              value={writeText}
              onChange={(e) => setWriteText(e.target.value.toUpperCase())}
            />
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={hwBusy || !writeText.trim()}
              onClick={() => runHardwareJob("write", writeText.trim())}
            >
              Write / Rewrite Card
            </button>
            {lastRead?.result_uid && (
              <span className="text-muted" style={{ fontSize: "0.8rem" }}>
                Last Card: <code>{lastRead.result_uid}</code> {lastRead.result_data ? `• "${lastRead.result_data}"` : ""}
              </span>
            )}
          </div>

          {/* Add / Register RFID Form */}
          <form onSubmit={handleAddOrUpdate} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(155px, 1fr))", gap: "10px", marginBottom: "1.25rem", padding: "12px", borderRadius: "var(--radius)", background: "var(--bg-input)", border: "1px solid var(--border)" }}>
            <input
              style={{ padding: "8px 10px", borderRadius: "var(--radius)", border: "1px solid var(--border)", background: "var(--bg-card)", color: "var(--text)", fontSize: "0.85rem" }}
              placeholder="Tag UID (e.g. A1B2C3D4) *"
              value={form.tag_uid}
              onChange={(e) => setForm({ ...form, tag_uid: e.target.value.toUpperCase() })}
              required
            />
            <input
              style={{ padding: "8px 10px", borderRadius: "var(--radius)", border: "1px solid var(--border)", background: "var(--bg-card)", color: "var(--text)", fontSize: "0.85rem" }}
              placeholder="Owner Full Name *"
              value={form.owner_name}
              onChange={(e) => setForm({ ...form, owner_name: e.target.value })}
              required
            />
            <input
              style={{ padding: "8px 10px", borderRadius: "var(--radius)", border: "1px solid var(--border)", background: "var(--bg-card)", color: "var(--text)", fontSize: "0.85rem" }}
              placeholder="Vehicle Plate *"
              value={form.vehicle_number}
              onChange={(e) => setForm({ ...form, vehicle_number: e.target.value.toUpperCase() })}
              required
            />
            <select
              style={{ padding: "8px 10px", borderRadius: "var(--radius)", border: "1px solid var(--border)", background: "var(--bg-card)", color: "var(--text)", fontSize: "0.85rem" }}
              value={form.role_label}
              onChange={(e) => setForm({ ...form, role_label: e.target.value })}
            >
              <option value="Resident">Resident</option>
              <option value="Faculty">Faculty</option>
              <option value="Staff">Staff</option>
              <option value="VIP">VIP</option>
            </select>
            <input
              style={{ padding: "8px 10px", borderRadius: "var(--radius)", border: "1px solid var(--border)", background: "var(--bg-card)", color: "var(--text)", fontSize: "0.85rem" }}
              placeholder="Flat / Dept (optional)"
              value={form.flat_or_dept}
              onChange={(e) => setForm({ ...form, flat_or_dept: e.target.value })}
            />
            <button type="submit" className="btn btn-primary">
              + Add RFID
            </button>
          </form>
        </>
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
                      <span className="badge badge-approved">ACCESS ACTIVE</span>
                    ) : (
                      <span className="badge badge-expired" title={tag.revoked_reason || "Removed"}>ACCESS REMOVED</span>
                    )}
                  </td>
                  <td style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className="btn btn-sm btn-outline"
                      onClick={() => handleSimulateTap(tag)}
                      title="Simulate direct RFID tap entry/exit"
                    >
                      Tap Entry/Exit
                    </button>
                    {canManage && (
                      <>
                        <button
                          type="button"
                          className={`btn btn-sm ${tag.is_active ? "btn-danger" : "btn-primary"}`}
                          onClick={() => handleAccessToggle(tag)}
                        >
                          {tag.is_active ? "Remove Access" : "Give Access"}
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-outline"
                          onClick={() => handleRewriteTag(tag)}
                        >
                          Rewrite
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-outline"
                          onClick={() => handleRemoveRfid(tag)}
                        >
                          Remove RFID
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
