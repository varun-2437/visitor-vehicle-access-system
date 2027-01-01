import { useState, useEffect } from "react";
import API from "../api";
import { downscaleImageFile } from "../utils/imageResize";

const VALIDITY_OPTIONS = [
  { value: 6, label: "6 Months" },
  { value: 12, label: "1 Year" },
  { value: 24, label: "2 Years" },
  { value: 36, label: "3 Years" },
  { value: 48, label: "4 Years (Max)" },
];

export default function PermanentVehicleCard({ ownerRole = "parent", user }) {
  const isFaculty = ownerRole === "faculty";
  const [record, setRecord] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const [form, setForm] = useState({
    vehicle_number: "",
    student_or_dept: user?.flat_number || "",
    validity_months: 12,
    rfid_tag_uid: "",
    driver_license_number: "",
    rc_book_number: "",
    plate_image_url: "",
  });

  const fetchMine = async () => {
    setLoading(true);
    try {
      const res = await API.get("/api/permanent-vehicles/mine");
      const data = res.data || null;
      setRecord(data);
      if (data) {
        setForm({
          vehicle_number: data.vehicle_number || "",
          student_or_dept: data.student_or_dept || user?.flat_number || "",
          validity_months: data.validity_months || 12,
          rfid_tag_uid: data.rfid_tag_uid || "",
          driver_license_number: data.driver_license_number || "",
          rc_book_number: data.rc_book_number || "",
          plate_image_url: data.plate_image_url || "",
        });
        setEditing(false);
      } else {
        setEditing(true);
      }
    } catch {
      setRecord(null);
      setEditing(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchMine();
  }, []);

  const handleSave = async (e) => {
    e.preventDefault();
    setError("");
    setSuccess("");
    const plate = form.vehicle_number.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
    if (!plate) {
      setError("Please enter a valid vehicle registration number.");
      return;
    }
    if (!isFaculty && !form.student_or_dept.trim()) {
      setError("Please enter the Student Name / Roll No to map this vehicle to student data.");
      return;
    }
    if (!form.driver_license_number.trim()) {
      setError("Driver's License Number is required for verification.");
      return;
    }
    if (!form.rc_book_number.trim()) {
      setError("RC Book Number is required for verification.");
      return;
    }
    if (!form.plate_image_url.trim()) {
      setError("Please upload a clear photo of the vehicle number plate.");
      return;
    }
    setSaving(true);
    try {
      const res = await API.post("/api/permanent-vehicles", {
        owner_role: ownerRole,
        vehicle_number: plate,
        validity_months: Number(form.validity_months),
        student_or_dept: form.student_or_dept.trim() || null,
        rfid_tag_uid: isFaculty ? form.rfid_tag_uid.trim().toUpperCase() || null : null,
        driver_license_number: form.driver_license_number.trim().toUpperCase(),
        rc_book_number: form.rc_book_number.trim().toUpperCase(),
        plate_image_url: form.plate_image_url,
      });
      setRecord(res.data);
      setEditing(false);
      setSuccess(
        "Permanent vehicle saved! It is now pending verification by the Security Guard."
      );
    } catch (err) {
      setError(err.response?.data?.detail || "Failed to save permanent vehicle.");
    } finally {
      setSaving(false);
    }
  };

  const formatDate = (iso) => {
    if (!iso) return "—";
    return new Date(iso).toLocaleDateString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  };

  const statusMeta = (rec) => {
    if (!rec) return null;
    if (rec.is_expired) {
      return { label: "EXPIRED", bg: "rgba(239,68,68,0.12)", color: "#dc2626", border: "rgba(239,68,68,0.3)" };
    }
    if (rec.verification_status === "verified") {
      return { label: "VERIFIED & ACTIVE", bg: "rgba(16,185,129,0.12)", color: "#059669", border: "rgba(16,185,129,0.3)" };
    }
    if (rec.verification_status === "rejected" || rec.verification_status === "revoked") {
      return { label: rec.verification_status.toUpperCase(), bg: "rgba(239,68,68,0.12)", color: "#dc2626", border: "rgba(239,68,68,0.3)" };
    }
    return { label: "PENDING GUARD VERIFICATION", bg: "rgba(245,158,11,0.12)", color: "#d97706", border: "rgba(245,158,11,0.3)" };
  };

  if (loading) {
    return (
      <div className="panel" style={{ marginBottom: "20px", padding: "20px" }}>
        <p style={{ margin: 0, color: "var(--text-muted)" }}>Loading permanent vehicle registration...</p>
      </div>
    );
  }

  const badge = statusMeta(record);

  return (
    <div className="panel" style={{ marginBottom: "22px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "12px", flexWrap: "wrap", marginBottom: "14px" }}>
        <div>
          <h3 style={{ margin: 0, fontSize: "1.08rem" }}>
            {isFaculty ? "Faculty Permanent Vehicle & RFID Fallback" : "Permanent Vehicle Registration (1 Vehicle / Parent)"}
          </h3>
          <p style={{ margin: "4px 0 0", fontSize: "0.84rem", color: "var(--text-muted)" }}>
            {isFaculty
              ? "Register 1 permanent vehicle (6 months to 4 years) for automatic ANPR gate access. Optionally link an RFID tag as fallback if the plate is tampered or unreadable."
              : "Register 1 permanent vehicle (6 months to 4 years) for recurring student visits. Once verified by the guard, ANPR grants entry/exit automatically without re-entering details."}
          </p>
        </div>
        {badge && !editing && (
          <span
            style={{
              padding: "4px 10px",
              borderRadius: "999px",
              fontSize: "0.75rem",
              fontWeight: 700,
              background: badge.bg,
              color: badge.color,
              border: `1px solid ${badge.border}`,
              whiteSpace: "nowrap",
            }}
          >
            {badge.label}
          </span>
        )}
      </div>

      {error && <div className="alert alert-error" style={{ marginBottom: "12px" }}>{error}</div>}
      {success && <div className="alert alert-success" style={{ marginBottom: "12px" }}>{success}</div>}

      {!editing && record ? (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: "12px", alignItems: "center" }}>
          <div style={{ padding: "12px", borderRadius: "10px", background: "var(--bg-muted, rgba(148,163,184,0.08))" }}>
            <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", textTransform: "uppercase", fontWeight: 700 }}>Vehicle Plate</div>
            <div style={{ fontSize: "1.1rem", fontWeight: 800, letterSpacing: "0.04em", marginTop: "4px" }}>{record.vehicle_number}</div>
          </div>
          <div style={{ padding: "12px", borderRadius: "10px", background: "var(--bg-muted, rgba(148,163,184,0.08))" }}>
            <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", textTransform: "uppercase", fontWeight: 700 }}>
              {isFaculty ? "Department / Cabin" : "Student / Roll No"}
            </div>
            <div style={{ fontSize: "0.95rem", fontWeight: 600, marginTop: "4px" }}>{record.student_or_dept || user?.flat_number || "—"}</div>
          </div>
          <div style={{ padding: "12px", borderRadius: "10px", background: "var(--bg-muted, rgba(148,163,184,0.08))" }}>
            <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", textTransform: "uppercase", fontWeight: 700 }}>Validity</div>
            <div style={{ fontSize: "0.9rem", fontWeight: 600, marginTop: "4px" }}>
              {record.validity_months} mo · until {formatDate(record.valid_until)}
            </div>
          </div>
          <div style={{ padding: "12px", borderRadius: "10px", background: "var(--bg-muted, rgba(148,163,184,0.08))" }}>
            <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", textTransform: "uppercase", fontWeight: 700 }}>Campus Status</div>
            <div style={{ fontSize: "0.95rem", fontWeight: 700, marginTop: "4px", color: record.last_status === "inside" ? "#059669" : "var(--text)" }}>
              {record.last_status === "inside" ? "● INSIDE CAMPUS" : "OUTSIDE"}
            </div>
          </div>
          {isFaculty && (
            <div style={{ padding: "12px", borderRadius: "10px", background: "var(--bg-muted, rgba(148,163,184,0.08))" }}>
              <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", textTransform: "uppercase", fontWeight: 700 }}>RFID Fallback Tag</div>
              <div style={{ fontSize: "0.92rem", fontWeight: 700, marginTop: "4px" }}>{record.rfid_tag_uid || "Not linked"}</div>
            </div>
          )}
          <div style={{ display: "flex", gap: "8px", justifyContent: "flex-end", alignItems: "center" }}>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditing(true)}>
              Update / Replace Vehicle
            </button>
          </div>
          {record.rejection_reason && (
            <div style={{ gridColumn: "1 / -1", fontSize: "0.84rem", color: "#dc2626" }}>
              Reason: {record.rejection_reason}
            </div>
          )}
        </div>
      ) : (
        <form onSubmit={handleSave} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "14px", alignItems: "end" }}>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label>Vehicle Number Plate *</label>
            <input
              type="text"
              value={form.vehicle_number}
              onChange={(e) => setForm({ ...form, vehicle_number: e.target.value.toUpperCase() })}
              placeholder="e.g. TN37CR4019"
              required
            />
          </div>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label>{isFaculty ? "Department / Cabin" : "Student Name / Roll No * (Mapped)"}</label>
            <input
              type="text"
              value={form.student_or_dept}
              onChange={(e) => setForm({ ...form, student_or_dept: e.target.value })}
              placeholder={isFaculty ? "e.g. CCE / Cabin 204" : "e.g. CB.SC.U4CSE23001"}
              required={!isFaculty}
            />
          </div>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label>Driver's License Number *</label>
            <input
              type="text"
              value={form.driver_license_number}
              onChange={(e) => setForm({ ...form, driver_license_number: e.target.value.toUpperCase() })}
              placeholder="e.g. TN3720190012345"
              required
            />
          </div>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label>RC Book Number *</label>
            <input
              type="text"
              value={form.rc_book_number}
              onChange={(e) => setForm({ ...form, rc_book_number: e.target.value.toUpperCase() })}
              placeholder="e.g. RC-TN37CR4019"
              required
            />
          </div>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label>Number Plate Photo *</label>
            <label
              className="btn btn-outline"
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "8px",
                width: "100%",
                height: "42px",
                margin: 0,
                cursor: "pointer",
                fontWeight: 600,
                borderColor: form.plate_image_url ? "var(--success, #059669)" : "var(--border)",
                color: form.plate_image_url ? "var(--success, #059669)" : "var(--text)",
              }}
            >
              {form.plate_image_url ? "Plate Photo Attached (Change)" : "Upload Plate Photo"}
              <input
                type="file"
                accept="image/*"
                capture="environment"
                style={{ display: "none" }}
                onChange={async (e) => {
                  const rawFile = e.target.files?.[0];
                  if (!rawFile) return;
                  const file = await downscaleImageFile(rawFile, 1024);
                  const reader = new FileReader();
                  reader.onload = () => setForm((prev) => ({ ...prev, plate_image_url: String(reader.result || "") }));
                  reader.readAsDataURL(file);
                }}
              />
            </label>
          </div>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label>Validity Period *</label>
            <select
              value={form.validity_months}
              onChange={(e) => setForm({ ...form, validity_months: Number(e.target.value) })}
            >
              {VALIDITY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
          </div>
          {isFaculty && (
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label>RFID Tag UID (Fallback)</label>
              <input
                type="text"
                value={form.rfid_tag_uid}
                onChange={(e) => setForm({ ...form, rfid_tag_uid: e.target.value.toUpperCase() })}
                placeholder="e.g. 11C53D69 (if plate tampered)"
              />
            </div>
          )}
          <div style={{ display: "flex", gap: "8px", gridColumn: "1 / -1", justifyContent: "flex-end", marginTop: "4px" }}>
            <button type="submit" className="btn btn-primary" disabled={saving} style={{ whiteSpace: "nowrap", height: "42px", padding: "0 20px" }}>
              {saving ? "Saving..." : record ? "Save & Re-Verify" : "Register Permanent Vehicle"}
            </button>
            {record && (
              <button type="button" className="btn btn-outline" onClick={() => setEditing(false)} style={{ height: "42px" }}>
                Cancel
              </button>
            )}
          </div>
        </form>
      )}
    </div>
  );
}
