import { useState, useEffect } from "react";
import API from "../api";
import Navbar from "../components/Navbar";
import Toast from "../components/Toast";
import CampusSketchBG from "../components/CampusSketchBG";
import CampusVehicleStats from "../components/CampusVehicleStats";
import RfidRegistryPanel from "../components/RfidRegistryPanel";
import PermanentVehiclesPanel from "../components/PermanentVehiclesPanel";
import { formatDateTime, getDateKey, formatDateGroupHeader, formatPassId, getPresetDateRange } from "../utils/datetime";
import { exportToCSV } from "../utils/exportCsv";
import {
  SearchIcon,
  SortIcon,
  PendingIcon,
  ApprovedUsersIcon,
  RejectedIcon,
  LogsIcon,
  ExportIcon,
  UserPlusIcon,
  CheckIcon,
  TrashIcon,
  FilterIcon,
  CalendarIcon,
  ClockIcon,
  AlertTriangleIcon,
  ImageIcon,
  RefreshIcon,
} from "../components/Icons";

const KeyIcon = ({ size = 20, className = "" }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4" />
  </svg>
);

export default function AdminDashboard() {
  const [users, setUsers] = useState([]);
  const [logs, setLogs] = useState([]);
  const [apiKeys, setApiKeys] = useState([]);
  const [anprSamples, setAnprSamples] = useState([]);
  const [loadingSamples, setLoadingSamples] = useState(false);
  const [previewSample, setPreviewSample] = useState(null);
  const [activeTab, setActiveTab] = useState("pending");
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [sortOrder, setSortOrder] = useState("id_asc");
  const [roleFilter, setRoleFilter] = useState("all");
  const [actionFilter, setActionFilter] = useState("all");
  const [methodFilter, setMethodFilter] = useState("all");
  
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [datePreset, setDatePreset] = useState("all");
  const [visibleCounts, setVisibleCounts] = useState({});

  const [toast, setToast] = useState({ message: "", type: "info" });
  const [formData, setFormData] = useState({
    username: "", email: "", password: "", full_name: "", role: "parent", flat_number: "",
  });
  const [apiKeyDescription, setApiKeyDescription] = useState("");
  const [newApiKey, setNewApiKey] = useState(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const applyDatePreset = (preset) => {
    setDatePreset(preset);
    const { fromDate: nextFrom, toDate: nextTo } = getPresetDateRange(preset);
    setFromDate(nextFrom);
    setToDate(nextTo);
  };

  const resetAllFilters = () => {
    setSearchQuery("");
    setRoleFilter("all");
    setActionFilter("all");
    setDatePreset("all");
    setFromDate("");
    setToDate("");
    setSortOrder("id_asc");
  };

  const handleExportUsersCSV = (list, filename) => {
    exportToCSV(filename, list, [
      { label: "ID", accessor: "id" },
      { label: "Full Name", accessor: "full_name" },
      { label: "Username", accessor: "username" },
      { label: "Email", accessor: "email" },
      { label: "Role", accessor: "role" },
      { label: "Flat Number", accessor: (r) => r.flat_number || "N/A" },
      { label: "Approval Status", accessor: (r) => r.approval_status.toUpperCase() },
      { label: "Rejection Reason", accessor: (r) => r.rejection_reason || "N/A" },
      { label: "Created At", accessor: (r) => formatDateTime(r.created_at) },
    ]);
    setToast({ message: `Exported ${filename}`, type: "success" });
  };

  const handleExportLogsCSV = () => {
    exportToCSV("system_access_logs.csv", dateFilteredLogs, [
      { label: "Log ID", accessor: "id" },
      { label: "Pass ID", accessor: (r) => r.visitor_pass?.id ? formatPassId(r.visitor_pass.id) : "N/A" },
      { label: "Gate Action", accessor: (r) => r.action.toUpperCase() },
      { label: "Visitor Name", accessor: (r) => r.visitor_pass?.visitor_name || "N/A" },
      { label: "Vehicle Number", accessor: (r) => r.visitor_pass?.vehicle_number || "N/A" },
      { label: "Purpose of Visit", accessor: (r) => r.visitor_pass?.purpose || "N/A" },
      { label: "Host / Student / Dept", accessor: (r) => r.visitor_pass?.resident?.full_name || r.owner_role || "N/A" },
      { label: "Roll No / Dept / Flat", accessor: (r) => r.visitor_pass?.resident?.flat_number || "N/A" },
      { label: "Logged By Guard", accessor: (r) => r.guard?.full_name || "N/A" },
      { label: "Timestamp", accessor: (r) => formatDateTime(r.timestamp) },
    ]);
    setToast({ message: "Exported access logs to CSV", type: "success" });
  };

  useEffect(() => {
    fetchUsers();
    fetchLogs();
    fetchApiKeys();
    fetchAnprSamples();
  }, []);

  const fetchAnprSamples = async () => {
    try {
      const res = await API.get("/api/admin/anpr-samples");
      setAnprSamples(Array.isArray(res.data) ? res.data : []);
    } catch {
      // ignore initial count error
    }
  };

  const fetchApiKeys = async () => {
    try {
      const res = await API.get("/api/admin/api-keys");
      setApiKeys(res.data);
    } catch (err) {
      console.error("Failed to fetch API keys:", err);
    }
  };

  const fetchUsers = async () => {
    try {
      const res = await API.get("/api/admin/users");
      setUsers(res.data);
      if (res.data.some((u) => u.approval_status === "pending" || (!u.is_approved && u.approval_status !== "rejected"))) {
        setActiveTab("pending");
      } else {
        setActiveTab("approved");
      }
    } catch (err) {
      setError("Failed to fetch users list");
    }
  };

  const fetchLogs = async () => {
    try {
      const res = await API.get("/api/admin/logs");
      setLogs(res.data);
    } catch (err) {
      console.error("Failed to fetch access logs:", err);
    }
  };

  const handleMarkExit = async (passObj) => {
    try {
      const res = await API.post(`/api/qr/passes/${passObj.id}/mark-exit`);
      if (res.data?.valid) {
        setToast({ message: res.data.message || "Vehicle marked as EXITED", type: "success" });
        await fetchLogs();
      } else {
        setToast({ message: res.data?.message || "Could not mark exit", type: "error" });
      }
    } catch (err) {
      setToast({
        message: err.response?.data?.detail || "Failed to mark vehicle as exited",
        type: "error",
      });
    }
  };

  const handleCreateUser = async (e) => {
    e.preventDefault();
    setError("");
    setMessage("");
    try {
      await API.post("/api/auth/register", formData);
      setMessage(`User '${formData.username}' created and approved successfully!`);
      setFormData({ username: "", email: "", password: "", full_name: "", role: "parent", flat_number: "" });
      setShowCreateForm(false);
      fetchUsers();
    } catch (err) {
      setError(err.response?.data?.detail || "Failed to create user");
    }
  };

  const handleApproveUser = async (userId, username) => {
    try {
      await API.put(`/api/admin/users/${userId}/approve`);
      const msg = `Account '${username}' has been APPROVED and activated!`;
      setMessage(msg);
      setToast({ message: msg, type: "success" });
      fetchUsers();
    } catch (err) {
      const errMsg = err.response?.data?.detail || "Failed to approve user";
      setError(errMsg);
      setToast({ message: errMsg, type: "error" });
    }
  };

  const handleRejectUser = async (userId, username) => {
    const reason = window.prompt(
      `Enter rejection reason for account '${username}':`,
      "Application details could not be verified by Admin."
    );
    if (reason === null) return;
    try {
      await API.put(`/api/admin/users/${userId}/reject`, { rejection_reason: reason });
      const msg = `Account '${username}' REJECTED (Reason: "${reason}").`;
      setMessage(msg);
      setToast({ message: msg, type: "warning" });
      fetchUsers();
    } catch (err) {
      const errMsg = err.response?.data?.detail || "Failed to reject user";
      setError(errMsg);
      setToast({ message: errMsg, type: "error" });
    }
  };

  const handleDeleteUser = async (userId, username) => {
    if (!window.confirm(`Delete user '${username}'? This action cannot be undone.`)) return;
    try {
      await API.delete(`/api/admin/users/${userId}`);
      const msg = `User '${username}' deleted successfully.`;
      setMessage(msg);
      setToast({ message: msg, type: "info" });
      fetchUsers();
    } catch (err) {
      const errMsg = err.response?.data?.detail || "Failed to delete user";
      setError(errMsg);
      setToast({ message: errMsg, type: "error" });
    }
  };

  const handleCreateApiKey = async (e) => {
    e.preventDefault();
    setError("");
    setMessage("");
    try {
      const res = await API.post("/api/admin/api-keys", { description: apiKeyDescription });
      setNewApiKey(res.data.api_key);
      setMessage(res.data.message);
      setApiKeyDescription("");
      setShowCreateForm(false);
      fetchApiKeys();
    } catch (err) {
      setError(err.response?.data?.detail || "Failed to create API key");
    }
  };

  const handleRevokeApiKey = async (keyId) => {
    if (!window.confirm("Revoke this API Key? Devices using it will lose access immediately.")) return;
    try {
      await API.delete(`/api/admin/api-keys/${keyId}`);
      setToast({ message: "API Key revoked successfully.", type: "success" });
      fetchApiKeys();
    } catch (err) {
      setToast({ message: "Failed to revoke API key", type: "error" });
    }
  };

  const sortData = (list) => {
    return [...list].sort((a, b) => {
      const aId = a.id || 0;
      const bId = b.id || 0;
      const aName = (a.full_name || a.username || a.visitor_pass?.visitor_name || "").toLowerCase();
      const bName = (b.full_name || b.username || b.visitor_pass?.visitor_name || "").toLowerCase();
      const aDate = new Date(a.created_at || a.timestamp || 0).getTime();
      const bDate = new Date(b.created_at || b.timestamp || 0).getTime();

      if (sortOrder === "id_asc") return aId - bId;
      if (sortOrder === "id_desc") return bId - aId;
      if (sortOrder === "name_asc") return aName.localeCompare(bName);
      if (sortOrder === "name_desc") return bName.localeCompare(aName);
      if (sortOrder === "date_desc") return bDate - aDate;
      if (sortOrder === "date_asc") return aDate - bDate;
      return 0;
    });
  };

  const filterByRole = (list) => {
    if (roleFilter === "all") return list;
    if (roleFilter === "admin") return list.filter((u) => u.role === "admin");
    if (roleFilter === "resident" || roleFilter === "parent") return list.filter((u) => u.role === "resident" || u.role === "parent");
    if (roleFilter === "faculty") return list.filter((u) => u.role === "faculty");
    if (roleFilter === "guard") return list.filter((u) => u.role === "guard");
    if (roleFilter === "other") return list.filter((u) => !["admin", "resident", "parent", "faculty", "guard"].includes(u.role));
    return list;
  };

  const filterBySearch = (list) => {
    if (!searchQuery.trim()) return list;
    const q = searchQuery.toLowerCase().trim();
    return list.filter(
      (u) =>
        (u.username && u.username.toLowerCase().includes(q)) ||
        (u.full_name && u.full_name.toLowerCase().includes(q)) ||
        (u.email && u.email.toLowerCase().includes(q)) ||
        (u.role && u.role.toLowerCase().includes(q)) ||
        (u.flat_number && u.flat_number.toLowerCase().includes(q))
    );
  };

  const filterByDateRange = (list, dateField = "timestamp") => {
    return list.filter((item) => {
      const rawDate = item[dateField] || item.created_at;
      if (!rawDate) return true;
      if (!fromDate && !toDate) return true;

      const isoStr = (typeof rawDate === "string" && !rawDate.endsWith("Z") && !rawDate.includes("+"))
        ? rawDate + "Z"
        : rawDate;
      const itemTime = new Date(isoStr).getTime();

      if (fromDate) {
        const fromTime = new Date(fromDate).getTime();
        if (itemTime < fromTime) return false;
      }
      if (toDate) {
        const toTime = new Date(toDate).getTime();
        if (itemTime > toTime) return false;
      }
      return true;
    });
  };

  const pendingUsers = sortData(filterByDateRange(filterByRole(filterBySearch(
    users.filter((u) => u.approval_status === "pending" || (!u.is_approved && u.approval_status !== "rejected"))
  )), "created_at"));
  
  const approvedUsers = sortData(filterByDateRange(filterByRole(filterBySearch(
    users.filter((u) => u.approval_status === "approved" || (u.is_approved && u.approval_status !== "rejected"))
  )), "created_at"));
  
  const rejectedUsers = sortData(filterByDateRange(filterByRole(filterBySearch(
    users.filter((u) => u.approval_status === "rejected")
  )), "created_at"));

  const filteredLogs = sortData(logs.filter((log) => {
    if (actionFilter !== "all" && log.action !== actionFilter) return false;
    if (methodFilter !== "all" && (log.access_method || "qr") !== methodFilter) return false;
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase().trim();
    const passIdStr = log.visitor_pass?.id ? formatPassId(log.visitor_pass.id).toLowerCase() : "";
    const rawPassIdStr = log.visitor_pass?.id ? String(log.visitor_pass.id) : "";
    return (
      passIdStr.includes(q) ||
      rawPassIdStr.includes(q) ||
      (log.action && log.action.toLowerCase().includes(q)) ||
      (log.visitor_pass?.vehicle_number && log.visitor_pass.vehicle_number.toLowerCase().includes(q)) ||
      (log.visitor_pass?.visitor_name && log.visitor_pass.visitor_name.toLowerCase().includes(q)) ||
      (log.guard?.full_name && log.guard.full_name.toLowerCase().includes(q))
    );
  }));

  const dateFilteredLogs = filterByDateRange(filteredLogs, "timestamp");

  const groupedLogs = (() => {
    const groups = {};
    dateFilteredLogs.forEach((log) => {
      const key = getDateKey(log.timestamp);
      if (!groups[key]) groups[key] = [];
      groups[key].push(log);
    });

    return Object.keys(groups)
      .sort((a, b) => b.localeCompare(a))
      .map((key) => ({
        dateKey: key,
        dateLabel: formatDateGroupHeader(key),
        logs: groups[key],
      }));
  })();

  const handleShowTenMore = (dateKey) => {
    setVisibleCounts((prev) => ({
      ...prev,
      [dateKey]: (prev[dateKey] || 10) + 10,
    }));
  };

  const handleViewAllForDay = (dateKey, totalCount) => {
    setVisibleCounts((prev) => ({
      ...prev,
      [dateKey]: totalCount,
    }));
  };

  const handleCollapseDay = (dateKey) => {
    setVisibleCounts((prev) => ({
      ...prev,
      [dateKey]: 10,
    }));
  };

  const toggleSort = (field) => {
    if (field === "id") {
      setSortOrder((prev) => (prev === "id_asc" ? "id_desc" : "id_asc"));
    } else if (field === "name") {
      setSortOrder((prev) => (prev === "name_asc" ? "name_desc" : "name_asc"));
    } else if (field === "date") {
      setSortOrder((prev) => (prev === "date_desc" ? "date_asc" : "date_desc"));
    }
  };

  const handleSelectInsideVehicles = () => {
    setActiveTab("logs");
    setActionFilter("all");
    applyDatePreset("all");
    setTimeout(() => {
      document.querySelector(".tabs")?.scrollIntoView({ behavior: "smooth" });
    }, 100);
  };

  const handleSelectVisitedVehicles = () => {
    setActiveTab("logs");
    setActionFilter("all");
    setDatePreset("today");
    applyDatePreset("today");
    setTimeout(() => {
      document.querySelector(".tabs")?.scrollIntoView({ behavior: "smooth" });
    }, 100);
  };

  return (
    <>
      <CampusSketchBG />
      <Navbar />
      <Toast message={toast.message} type={toast.type} onClose={() => setToast({ message: "", type: "info" })} />

      <div className="dashboard">
        <h2>Admin Console</h2>

        {/* Top Campus Vehicle Statistics Overview (Click any card to inspect respective logs) */}
        <CampusVehicleStats
          refreshTrigger={logs.length}
          onSelectInside={handleSelectInsideVehicles}
          onSelectVisited={handleSelectVisitedVehicles}
        />

        {message && <div className="alert alert-success">{message}</div>}
        {error && <div className="alert alert-error">{error}</div>}

        <div style={{ background: "var(--bg-card)", border: "1px solid var(--border)", borderRadius: "var(--radius)", padding: "16px", marginBottom: "20px" }}>
          <div style={{ display: "flex", gap: "12px", alignItems: "center", marginBottom: "12px", flexWrap: "wrap" }}>
            <div className="search-filter-box" style={{ flex: 1, minWidth: "260px", marginBottom: 0 }}>
              <SearchIcon className="search-icon" size={16} />
              <input
                type="text"
                className="search-input"
                placeholder="Search users or logs by name, username, email, role, flat, vehicle..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>

            {activeTab !== "logs" ? (
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <label style={{ fontSize: "0.85rem", color: "var(--text-muted)", fontWeight: 600, whiteSpace: "nowrap", display: "flex", alignItems: "center", gap: "4px" }}>
                  <FilterIcon size={16} /> Filter Role:
                </label>
                <select
                  value={roleFilter}
                  onChange={(e) => setRoleFilter(e.target.value)}
                  style={{
                    padding: "10px 14px",
                    fontSize: "0.875rem",
                    borderRadius: "var(--radius)",
                    border: "1px solid var(--border)",
                    background: "var(--bg-input)",
                    color: "var(--text)",
                    fontWeight: 500,
                    cursor: "pointer"
                  }}
                >
                  <option value="all">All Roles</option>
                  <option value="admin">Admins Only</option>
                  <option value="parent">Parents Only</option>
                  <option value="faculty">Faculty Only</option>
                  <option value="guard">Guards Only</option>
                  <option value="other">Others Only</option>
                </select>
              </div>
            ) : (
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <label style={{ fontSize: "0.85rem", color: "var(--text-muted)", fontWeight: 600, whiteSpace: "nowrap", display: "flex", alignItems: "center", gap: "4px" }}>
                  <FilterIcon size={16} /> Filter Action:
                </label>
                <select
                  value={actionFilter}
                  onChange={(e) => setActionFilter(e.target.value)}
                  style={{
                    padding: "10px 14px",
                    fontSize: "0.875rem",
                    borderRadius: "var(--radius)",
                    border: "1px solid var(--border)",
                    background: "var(--bg-input)",
                    color: "var(--text)",
                    fontWeight: 500,
                    cursor: "pointer"
                  }}
                >
                  <option value="all">All Gate Actions</option>
                  <option value="entry">Vehicle Entry Only</option>
                  <option value="exit">Vehicle Exit Only</option>
                </select>
                <select
                  value={methodFilter}
                  onChange={(e) => setMethodFilter(e.target.value)}
                  style={{
                    padding: "10px 14px",
                    fontSize: "0.875rem",
                    borderRadius: "var(--radius)",
                    border: "1px solid var(--border)",
                    background: "var(--bg-input)",
                    color: "var(--text)",
                    fontWeight: 500,
                    cursor: "pointer"
                  }}
                >
                  <option value="all">All Methods (RFID / ANPR / QR)</option>
                  <option value="rfid">RFID Only</option>
                  <option value="anpr">ANPR Only</option>
                  <option value="qr">QR Pass Only</option>
                  <option value="manual">Manual Entry Only</option>
                </select>
              </div>
            )}

            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <label style={{ fontSize: "0.85rem", color: "var(--text-muted)", fontWeight: 600, whiteSpace: "nowrap", display: "flex", alignItems: "center", gap: "4px" }}>
                <SortIcon size={16} /> Sort By:
              </label>
              <select
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value)}
                style={{
                  padding: "10px 14px",
                  fontSize: "0.875rem",
                  borderRadius: "var(--radius)",
                  border: "1px solid var(--border)",
                  background: "var(--bg-input)",
                  color: "var(--text)",
                  fontWeight: 500,
                  cursor: "pointer"
                }}
              >
                <option value="id_asc">ID: Ascending (1 to N)</option>
                <option value="id_desc">ID: Descending (N to 1)</option>
                <option value="name_asc">Name: A to Z</option>
                <option value="name_desc">Name: Z to A</option>
                <option value="date_desc">Created/Time: Newest First</option>
                <option value="date_asc">Created/Time: Oldest First</option>
              </select>
            </div>
          </div>

          <div style={{ display: "flex", gap: "12px", alignItems: "center", flexWrap: "wrap", borderTop: "1px solid var(--border)", paddingTop: "12px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
              <CalendarIcon size={16} style={{ color: "var(--primary)" }} />
              <span style={{ fontSize: "0.85rem", fontWeight: 600, color: "var(--text-muted)" }}>Date Presets:</span>
              <div style={{ display: "flex", gap: "4px" }}>
                <button type="button" className={`btn btn-sm ${datePreset === "all" ? "btn-primary" : "btn-outline"}`} onClick={() => applyDatePreset("all")}>All Time</button>
                <button type="button" className={`btn btn-sm ${datePreset === "today" ? "btn-primary" : "btn-outline"}`} onClick={() => applyDatePreset("today")}>Today</button>
                <button type="button" className={`btn btn-sm ${datePreset === "yesterday" ? "btn-primary" : "btn-outline"}`} onClick={() => applyDatePreset("yesterday")}>Yesterday</button>
                <button type="button" className={`btn btn-sm ${datePreset === "last7" ? "btn-primary" : "btn-outline"}`} onClick={() => applyDatePreset("last7")}>Last 7 Days</button>
              </div>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: "8px", marginLeft: "auto", flexWrap: "wrap" }}>
              <label style={{ fontSize: "0.85rem", color: "var(--text-muted)", fontWeight: 600, display: "flex", alignItems: "center", gap: "4px" }}>
                <ClockIcon size={14} /> From:
              </label>
              <input
                type="datetime-local"
                value={fromDate}
                onChange={(e) => { setFromDate(e.target.value); setDatePreset("custom"); }}
                style={{ padding: "6px 10px", fontSize: "0.8rem", borderRadius: "var(--radius)", border: "1px solid var(--border)", background: "var(--bg-input)", color: "var(--text)" }}
              />

              <label style={{ fontSize: "0.85rem", color: "var(--text-muted)", fontWeight: 600, display: "flex", alignItems: "center", gap: "4px" }}>
                <ClockIcon size={14} /> To:
              </label>
              <input
                type="datetime-local"
                value={toDate}
                onChange={(e) => { setToDate(e.target.value); setDatePreset("custom"); }}
                style={{ padding: "6px 10px", fontSize: "0.8rem", borderRadius: "var(--radius)", border: "1px solid var(--border)", background: "var(--bg-input)", color: "var(--text)" }}
              />

              {(fromDate || toDate || searchQuery || roleFilter !== "all" || actionFilter !== "all" || datePreset !== "all") && (
                <button type="button" className="btn btn-outline btn-sm" onClick={resetAllFilters} style={{ fontSize: "0.8rem" }}>
                  Clear Filters
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="tabs">
          <button
            className={`tab ${activeTab === "pending" ? "active" : ""}`}
            onClick={() => setActiveTab("pending")}
            style={{ display: "flex", alignItems: "center", gap: "6px" }}
          >
            <PendingIcon size={16} /> Pending Approvals ({pendingUsers.length})
          </button>
          <button
            className={`tab ${activeTab === "approved" ? "active" : ""}`}
            onClick={() => setActiveTab("approved")}
            style={{ display: "flex", alignItems: "center", gap: "6px" }}
          >
            <ApprovedUsersIcon size={16} /> Approved Users ({approvedUsers.length})
          </button>
          <button
            className={`tab ${activeTab === "rejected" ? "active" : ""}`}
            onClick={() => setActiveTab("rejected")}
            style={{ display: "flex", alignItems: "center", gap: "6px" }}
          >
            <RejectedIcon size={16} /> Rejected List ({rejectedUsers.length})
          </button>
          <button
            className={`tab ${activeTab === "logs" ? "active" : ""}`}
            onClick={() => setActiveTab("logs")}
            style={{ display: "flex", alignItems: "center", gap: "6px" }}
          >
            <LogsIcon size={16} /> System Access Logs ({dateFilteredLogs.length})
          </button>
          <button
            className={`tab ${activeTab === "apikeys" ? "active" : ""}`}
            onClick={() => { setActiveTab("apikeys"); setShowCreateForm(false); setNewApiKey(null); }}
            style={{ display: "flex", alignItems: "center", gap: "6px" }}
          >
            <KeyIcon size={16} /> Hardware API Keys
          </button>
          <button
            className={`tab ${activeTab === "rfid" ? "active" : ""}`}
            onClick={() => setActiveTab("rfid")}
            style={{ display: "flex", alignItems: "center", gap: "6px" }}
          >
            <KeyIcon size={16} /> RFID Registry
          </button>
          <button
            className={`tab ${activeTab === "permanent" ? "active" : ""}`}
            onClick={() => setActiveTab("permanent")}
            style={{ display: "flex", alignItems: "center", gap: "6px" }}
          >
            <KeyIcon size={16} /> Permanent Vehicles
          </button>
          <button
            className={`tab ${activeTab === "anpr_images" ? "active" : ""}`}
            onClick={async () => {
              setActiveTab("anpr_images");
              setLoadingSamples(true);
              try {
                const res = await API.get("/api/admin/anpr-samples");
                setAnprSamples(Array.isArray(res.data) ? res.data : []);
              } catch {
                setAnprSamples([]);
              } finally {
                setLoadingSamples(false);
              }
            }}
            style={{ display: "flex", alignItems: "center", gap: "6px" }}
          >
            <ImageIcon size={16} /> ANPR Scan Images ({anprSamples.length})
          </button>
        </div>

        {activeTab === "anpr_images" && (
          <div className="panel">
            <div className="panel-header">
              <h3 style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <ImageIcon size={18} /> Saved ANPR Scan Images ({anprSamples.length})
              </h3>
              <button
                className="btn btn-outline btn-sm"
                onClick={async () => {
                  setLoadingSamples(true);
                  try {
                    const res = await API.get("/api/admin/anpr-samples");
                    setAnprSamples(Array.isArray(res.data) ? res.data : []);
                  } finally {
                    setLoadingSamples(false);
                  }
                }}
                style={{ display: "flex", alignItems: "center", gap: "4px" }}
              >
                <RefreshIcon size={14} /> Refresh
              </button>
            </div>
            {loadingSamples ? (
              <p className="empty-state">Loading saved ANPR images...</p>
            ) : anprSamples.length === 0 ? (
              <p className="empty-state">No ANPR scan images saved yet. Scan a vehicle plate to capture samples.</p>
            ) : (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(250px, 1fr))", gap: "14px", marginTop: "12px" }}>
                {anprSamples.map((s) => (
                  <div key={s.id} style={{ border: "1px solid var(--border)", borderRadius: "10px", overflow: "hidden", background: "var(--bg-input)", display: "flex", flexDirection: "column" }}>
                    <img
                      src={s.image_data}
                      alt={s.plate_number}
                      onClick={() => setPreviewSample(s)}
                      title="Click to inspect full photo"
                      style={{ width: "100%", height: "150px", objectFit: "contain", display: "block", background: "#0f172a", cursor: "pointer", padding: "4px" }}
                    />
                    <div style={{ padding: "12px", display: "flex", flexDirection: "column", flex: 1 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "6px" }}>
                        <strong style={{ fontSize: "1rem", letterSpacing: "0.04em" }}>{s.plate_number}</strong>
                        <span className="badge badge-in_campus" style={{ fontSize: "0.72rem" }}>{Math.round(Number(s.confidence || 0))}% conf</span>
                      </div>
                      <div style={{ fontSize: "0.74rem", color: "var(--text-muted)", marginTop: "4px" }}>
                        {formatDateTime(s.created_at)}
                      </div>
                      <div style={{ marginTop: "8px", padding: "8px 10px", borderRadius: "8px", background: "var(--bg-card)", border: "1px solid var(--border)", fontSize: "0.78rem" }}>
                        {s.visitor_pass ? (
                          <>
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "6px" }}>
                              <span className="pass-id-tag">{formatPassId(s.visitor_pass.id)}</span>
                              <span className={`badge badge-${s.visitor_pass.status}`} style={{ fontSize: "0.68rem" }}>
                                {String(s.visitor_pass.status || "").replace("_", " ").toUpperCase()}
                              </span>
                            </div>
                            <div style={{ marginTop: "4px", fontWeight: 600, color: "var(--text)" }}>
                              {s.visitor_pass.visitor_name}
                            </div>
                            <div style={{ fontSize: "0.72rem", color: "var(--text-muted)" }}>
                              {s.visitor_pass.purpose || "Visitor Pass"}{s.visitor_pass.resident_name ? ` · ${s.visitor_pass.resident_name}` : ""}
                            </div>
                          </>
                        ) : (
                          <span style={{ color: "var(--text-muted)" }}>No linked visitor pass</span>
                        )}
                      </div>
                      <div style={{ display: "flex", gap: "6px", marginTop: "auto", paddingTop: "10px" }}>
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          style={{ flex: 1 }}
                          onClick={() => setPreviewSample(s)}
                        >
                          View
                        </button>
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          style={{ flex: 1, color: "var(--danger, #dc2626)" }}
                          onClick={async () => {
                            await API.delete(`/api/admin/anpr-samples/${s.id}`);
                            setAnprSamples((prev) => prev.filter((item) => item.id !== s.id));
                          }}
                        >
                          <TrashIcon size={13} /> Delete
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {previewSample && (
          <div
            onClick={() => setPreviewSample(null)}
            style={{
              position: "fixed",
              inset: 0,
              background: "rgba(15, 23, 42, 0.78)",
              zIndex: 9999,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: "16px",
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                background: "#ffffff",
                color: "#0f172a",
                borderRadius: "14px",
                maxWidth: "680px",
                width: "100%",
                overflow: "hidden",
                boxShadow: "0 20px 50px rgba(0,0,0,0.35)",
              }}
            >
              <img
                src={previewSample.image_data}
                alt={previewSample.plate_number}
                style={{ width: "100%", maxHeight: "70vh", objectFit: "contain", background: "#0f172a", display: "block" }}
              />
              <div style={{ padding: "14px 18px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
                <div>
                  <strong style={{ fontSize: "1.15rem", letterSpacing: "0.05em" }}>{previewSample.plate_number}</strong>
                  <div style={{ fontSize: "0.82rem", color: "#475569", marginTop: "2px" }}>
                    {Math.round(Number(previewSample.confidence || 0))}% confidence • {formatDateTime(previewSample.created_at)}
                  </div>
                  {previewSample.visitor_pass && (
                    <div style={{ fontSize: "0.82rem", color: "#0f172a", marginTop: "6px" }}>
                      <strong>Pass {formatPassId(previewSample.visitor_pass.id)}:</strong> {previewSample.visitor_pass.visitor_name} ({previewSample.visitor_pass.purpose || "Visitor Pass"})
                      {previewSample.visitor_pass.resident_name ? ` — Host: ${previewSample.visitor_pass.resident_name}` : ""}
                    </div>
                  )}
                </div>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => setPreviewSample(null)}>
                  Close
                </button>
              </div>
            </div>
          </div>
        )}

        {activeTab === "pending" && (
          <div className="panel">
            <div className="panel-header">
              <h3 style={{ display: "flex", alignItems: "center", gap: "8px" }}><PendingIcon size={18} /> Pending Registration Requests</h3>
              <button className="btn btn-outline btn-sm" onClick={() => handleExportUsersCSV(pendingUsers, "pending_user_requests.csv")} style={{ display: "flex", alignItems: "center", gap: "4px" }}><ExportIcon size={14} /> Export CSV</button>
            </div>

            {pendingUsers.length === 0 ? (
              <p className="empty-state">No pending registration requests matching your filter criteria.</p>
            ) : (
              <div className="data-table-container">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>Full Name</th>
                      <th>Username</th>
                      <th>Email</th>
                      <th>Role</th>
                      <th>Flat Number</th>
                      <th>Requested At</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pendingUsers.map((u) => (
                      <tr key={u.id}>
                        <td>{u.id}</td>
                        <td><strong>{u.full_name}</strong></td>
                        <td><code>{u.username}</code></td>
                        <td>{u.email}</td>
                        <td><span className={`badge badge-${u.role}`}>{u.role}</span></td>
                        <td>{u.flat_number || "—"}</td>
                        <td>{formatDateTime(u.created_at)}</td>
                        <td>
                          <div style={{ display: "flex", gap: "6px" }}>
                            <button
                              className="btn btn-primary btn-sm"
                              onClick={() => handleApproveUser(u.id, u.username)}
                              style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}
                            >
                              <CheckIcon size={14} /> Approve
                            </button>
                            <button
                              className="btn btn-danger btn-sm"
                              onClick={() => handleRejectUser(u.id, u.username)}
                              style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}
                            >
                              <TrashIcon size={14} /> Reject
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {previewSample && (
          <div
            onClick={() => setPreviewSample(null)}
            style={{
              position: "fixed",
              inset: 0,
              background: "rgba(15, 23, 42, 0.78)",
              zIndex: 9999,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: "16px",
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                background: "#ffffff",
                color: "#0f172a",
                borderRadius: "14px",
                maxWidth: "680px",
                width: "100%",
                overflow: "hidden",
                boxShadow: "0 20px 50px rgba(0,0,0,0.35)",
              }}
            >
              <img
                src={previewSample.image_data}
                alt={previewSample.plate_number}
                style={{ width: "100%", maxHeight: "70vh", objectFit: "contain", background: "#0f172a", display: "block" }}
              />
              <div style={{ padding: "14px 18px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
                <div>
                  <strong style={{ fontSize: "1.15rem", letterSpacing: "0.05em" }}>{previewSample.plate_number}</strong>
                  <div style={{ fontSize: "0.82rem", color: "#475569", marginTop: "2px" }}>
                    {Math.round(Number(previewSample.confidence || 0))}% confidence • {formatDateTime(previewSample.created_at)}
                  </div>
                  {previewSample.visitor_pass && (
                    <div style={{ fontSize: "0.82rem", color: "#0f172a", marginTop: "6px" }}>
                      <strong>Pass {formatPassId(previewSample.visitor_pass.id)}:</strong> {previewSample.visitor_pass.visitor_name} ({previewSample.visitor_pass.purpose || "Visitor Pass"})
                      {previewSample.visitor_pass.resident_name ? ` — Host: ${previewSample.visitor_pass.resident_name}` : ""}
                    </div>
                  )}
                </div>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => setPreviewSample(null)}>
                  Close
                </button>
              </div>
            </div>
          </div>
        )}

        {activeTab === "approved" && (
          <div className="panel">
            <div className="panel-header">
              <h3 style={{ display: "flex", alignItems: "center", gap: "8px" }}><ApprovedUsersIcon size={18} /> Approved System Users</h3>
              <div style={{ display: "flex", gap: "8px" }}>
                <button className="btn btn-outline btn-sm" onClick={() => handleExportUsersCSV(approvedUsers, "approved_system_users.csv")} style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}><ExportIcon size={14} /> Export CSV</button>
                <button className="btn btn-primary btn-sm" onClick={() => setShowCreateForm(!showCreateForm)} style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
                  {showCreateForm ? "Cancel" : <><UserPlusIcon size={14} /> Create Admin User</>}
                </button>
              </div>
            </div>

            {showCreateForm && (() => {
              const isCreateUserDisabled = !formData.full_name.trim() || !formData.username.trim() || !formData.email.trim() || !formData.password.trim() || ((formData.role === "resident" || formData.role === "parent" || formData.role === "faculty") && !formData.flat_number.trim());
              return (
                <form className="create-form" onSubmit={handleCreateUser}>
                  <div className="form-row">
                    <div className="form-group"><label>Full Name *</label><input value={formData.full_name} onChange={(e) => setFormData({ ...formData, full_name: e.target.value })} required /></div>
                    <div className="form-group"><label>Username *</label><input value={formData.username} onChange={(e) => setFormData({ ...formData, username: e.target.value })} required /></div>
                  </div>
                  <div className="form-row">
                    <div className="form-group"><label>Email *</label><input type="email" value={formData.email} onChange={(e) => setFormData({ ...formData, email: e.target.value })} required /></div>
                    <div className="form-group"><label>Password *</label><input type="password" value={formData.password} onChange={(e) => setFormData({ ...formData, password: e.target.value })} required /></div>
                  </div>
                  <div className="form-row">
                    <div className="form-group"><label>Role *</label><select value={formData.role} onChange={(e) => setFormData({ ...formData, role: e.target.value })}><option value="parent">Parent</option><option value="faculty">Faculty</option><option value="guard">Security Guard</option><option value="admin">Admin</option></select></div>
                    <div className="form-group"><label>{formData.role === "faculty" ? "Department / Cabin *" : formData.role === "parent" || formData.role === "resident" ? "Student Roll No *" : "Unit / Dept"}</label><input value={formData.flat_number} onChange={(e) => setFormData({ ...formData, flat_number: e.target.value })} required={formData.role === "resident" || formData.role === "parent" || formData.role === "faculty"} /></div>
                  </div>
                  <button type="submit" className="btn btn-primary" disabled={isCreateUserDisabled}>Create User</button>
                </form>
              );
            })()}

            <div className="data-table-container">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Name</th>
                    <th>Username</th>
                    <th>Email</th>
                    <th>Role</th>
                    <th>Flat</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {approvedUsers.map((u) => (
                    <tr key={u.id}>
                      <td>{u.id}</td>
                      <td><strong>{u.full_name}</strong></td>
                      <td><code>{u.username}</code></td>
                      <td>{u.email}</td>
                      <td><span className={`badge badge-${u.role}`}>{u.role}</span></td>
                      <td>{u.flat_number || "—"}</td>
                      <td><span className="badge badge-approved">APPROVED</span></td>
                      <td><button className="btn btn-danger btn-sm" onClick={() => handleDeleteUser(u.id, u.username)} disabled={u.role === "admin"}>Delete</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === "rejected" && (
          <div className="panel">
            <div className="panel-header">
              <h3 style={{ display: "flex", alignItems: "center", gap: "8px" }}><RejectedIcon size={18} /> Rejected Registration Requests</h3>
              <button className="btn btn-outline btn-sm" onClick={() => handleExportUsersCSV(rejectedUsers, "rejected_user_requests.csv")} style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}><ExportIcon size={14} /> Export CSV</button>
            </div>

            {rejectedUsers.length === 0 ? (
              <p className="empty-state">No rejected accounts matching your filter criteria.</p>
            ) : (
              <div className="data-table-container">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>ID</th>
                      <th>Full Name</th>
                      <th>Username</th>
                      <th>Email</th>
                      <th>Role</th>
                      <th>Status</th>
                      <th>Rejection Reason</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rejectedUsers.map((u) => (
                      <tr key={u.id}>
                        <td>{u.id}</td>
                        <td><strong>{u.full_name}</strong></td>
                        <td><code>{u.username}</code></td>
                        <td>{u.email}</td>
                        <td><span className={`badge badge-${u.role}`}>{u.role}</span></td>
                        <td><span className="badge badge-expired">REJECTED</span></td>
                        <td><code style={{ color: "var(--danger)" }}>{u.rejection_reason || "Application details could not be verified by Admin."}</code></td>
                        <td>
                          <div style={{ display: "flex", gap: "6px" }}>
                            <button className="btn btn-primary btn-sm" onClick={() => handleApproveUser(u.id, u.username)}>Approve</button>
                            <button className="btn btn-danger btn-sm" onClick={() => handleDeleteUser(u.id, u.username)}>Delete</button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {previewSample && (
          <div
            onClick={() => setPreviewSample(null)}
            style={{
              position: "fixed",
              inset: 0,
              background: "rgba(15, 23, 42, 0.78)",
              zIndex: 9999,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: "16px",
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                background: "#ffffff",
                color: "#0f172a",
                borderRadius: "14px",
                maxWidth: "680px",
                width: "100%",
                overflow: "hidden",
                boxShadow: "0 20px 50px rgba(0,0,0,0.35)",
              }}
            >
              <img
                src={previewSample.image_data}
                alt={previewSample.plate_number}
                style={{ width: "100%", maxHeight: "70vh", objectFit: "contain", background: "#0f172a", display: "block" }}
              />
              <div style={{ padding: "14px 18px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
                <div>
                  <strong style={{ fontSize: "1.15rem", letterSpacing: "0.05em" }}>{previewSample.plate_number}</strong>
                  <div style={{ fontSize: "0.82rem", color: "#475569", marginTop: "2px" }}>
                    {Math.round(Number(previewSample.confidence || 0))}% confidence • {formatDateTime(previewSample.created_at)}
                  </div>
                  {previewSample.visitor_pass && (
                    <div style={{ fontSize: "0.82rem", color: "#0f172a", marginTop: "6px" }}>
                      <strong>Pass {formatPassId(previewSample.visitor_pass.id)}:</strong> {previewSample.visitor_pass.visitor_name} ({previewSample.visitor_pass.purpose || "Visitor Pass"})
                      {previewSample.visitor_pass.resident_name ? ` — Host: ${previewSample.visitor_pass.resident_name}` : ""}
                    </div>
                  )}
                </div>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => setPreviewSample(null)}>
                  Close
                </button>
              </div>
            </div>
          </div>
        )}

        {activeTab === "logs" && (
          <div className="panel">
            <div className="panel-header">
              <h3 style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <LogsIcon size={18} /> Access Activity Logs ({dateFilteredLogs.length} Records)
              </h3>
              <button className="btn btn-outline btn-sm" onClick={handleExportLogsCSV} style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
                <ExportIcon size={14} /> Export CSV
              </button>
            </div>

            {groupedLogs.length === 0 ? (
              <p className="empty-state">No matching vehicle access logs found for the selected date range and filter criteria.</p>
            ) : (
              groupedLogs.map((group) => {
                const visibleLimit = visibleCounts[group.dateKey] || 10;
                const displayedLogs = group.logs.slice(0, visibleLimit);
                const entryCount = group.logs.filter((l) => l.action === "entry").length;
                const exitCount = group.logs.filter((l) => l.action === "exit").length;

                return (
                  <div key={group.dateKey} className="date-group-card" style={{ marginBottom: "24px", border: "1px solid var(--border)", borderRadius: "var(--radius)", overflow: "hidden", background: "var(--bg-card)" }}>
                    <div className="date-group-header" style={{ padding: "14px 18px", background: "var(--bg-input)", borderBottom: "1px solid var(--border)", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px" }}>
                      <h4 style={{ margin: 0, fontSize: "0.98rem", fontWeight: 700, color: "var(--text)", display: "flex", alignItems: "center", gap: "8px" }}>
                        <CalendarIcon size={18} style={{ color: "var(--primary)" }} /> {group.dateLabel}
                      </h4>
                      <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                        <span className="badge badge-approved" style={{ fontSize: "0.78rem" }}>
                          Total: {group.logs.length} Vehicles ({entryCount} ENTRY, {exitCount} EXIT)
                        </span>
                        {group.logs.length > 10 && (
                          <span style={{ fontSize: "0.8rem", color: "var(--text-muted)", fontWeight: 500 }}>
                            Showing {displayedLogs.length} of {group.logs.length}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="data-table-container">
                      <table className="data-table" style={{ margin: 0 }}>
                        <thead>
                          <tr>
                            <th style={{ whiteSpace: "nowrap" }}>Log ID</th>
                            <th style={{ whiteSpace: "nowrap" }}>Pass ID</th>
                            <th style={{ whiteSpace: "nowrap" }}>Action</th>
                            <th>Visitor</th>
                            <th style={{ whiteSpace: "nowrap" }}>Vehicle Plate</th>
                            <th>Purpose</th>
                            <th>Host / Unit</th>
                            <th>Guard</th>
                            <th style={{ whiteSpace: "nowrap" }}>Logged At</th>
                            <th style={{ whiteSpace: "nowrap" }}>Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {displayedLogs.map((log) => {
                            const cleanVisitor = String(log.visitor_pass?.visitor_name || log.visitor_name || "—").replace(/\\[rn]|[\r\n]+/g, " ").trim() || "—";
                            const cleanPlate = String(log.visitor_pass?.vehicle_number || log.vehicle_number || "—").replace(/\\[rn]|[\r\n]+/g, " ").trim() || "—";
                            const cleanPurpose = String(log.purpose || log.visitor_pass?.purpose || (log.access_method === "rfid" ? "Pre-Registered RFID" : "—")).replace(/\\[rn]|[\r\n]+/g, " ").trim() || "—";
                            const hostName = log.visitor_pass?.resident?.full_name || "—";
                            const hostUnit = log.visitor_pass?.resident?.flat_number || "Gate";
                            return (
                            <tr key={log.id}>
                              <td style={{ whiteSpace: "nowrap" }}>{log.id}</td>
                              <td style={{ whiteSpace: "nowrap" }}>
                                {log.visitor_pass?.id ? (
                                  <span className="pass-id-tag">{formatPassId(log.visitor_pass.id)}</span>
                                ) : (
                                  <span className="badge badge-approved">{(log.access_method || "rfid").toUpperCase()}</span>
                                )}
                              </td>
                              <td style={{ whiteSpace: "nowrap" }}>
                                <div style={{ display: "inline-flex", alignItems: "center", gap: "5px", flexWrap: "nowrap" }}>
                                  <span className={`badge badge-${log.action}`}>{log.action.toUpperCase()}</span>
                                  <span className="badge badge-not_inside" style={{ fontSize: "0.7rem" }}>{(log.access_method || "qr").toUpperCase()}</span>
                                </div>
                              </td>
                              <td style={{ minWidth: "110px" }}><strong>{cleanVisitor}</strong></td>
                              <td style={{ whiteSpace: "nowrap" }}><code>{cleanPlate}</code></td>
                              <td>{cleanPurpose}</td>
                              <td style={{ minWidth: "130px" }}>{hostName === "—" ? hostUnit : `${hostName} (${hostUnit})`}</td>
                              <td style={{ whiteSpace: "nowrap" }}>{log.guard?.full_name || "—"}</td>
                              <td style={{ whiteSpace: "nowrap", fontSize: "0.84rem" }}>{formatDateTime(log.timestamp)}</td>
                              <td style={{ whiteSpace: "nowrap" }}>
                                {log.visitor_pass && (log.visitor_pass.status === "in_campus" || log.visitor_pass.status === "used") ? (
                                  <button
                                    type="button"
                                    className="btn btn-primary btn-sm"
                                    onClick={() => handleMarkExit(log.visitor_pass)}
                                  >
                                    Mark Exit
                                  </button>
                                ) : (
                                  <span style={{ color: "var(--text-muted)", fontSize: "0.8rem" }}>—</span>
                                )}
                              </td>
                            </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {group.logs.length > 10 && (
                      <div style={{ padding: "12px 18px", background: "var(--bg-card)", borderTop: "1px solid var(--border)", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px" }}>
                        <div style={{ display: "flex", gap: "8px" }}>
                          {displayedLogs.length < group.logs.length && (
                            <>
                              <button className="btn btn-outline btn-sm" onClick={() => handleShowTenMore(group.dateKey)}>
                                + Show 10 More ({group.logs.length - displayedLogs.length} remaining)
                              </button>
                              <button className="btn btn-primary btn-sm" onClick={() => handleViewAllForDay(group.dateKey, group.logs.length)}>
                                View All ({group.logs.length}) Vehicles
                              </button>
                            </>
                          )}
                        </div>
                        {visibleLimit > 10 && (
                          <button className="btn btn-outline btn-sm" onClick={() => handleCollapseDay(group.dateKey)}>
                            Collapse to 10
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}

        {activeTab === "rfid" && (
          <RfidRegistryPanel canManage={true} onLogUpdate={fetchLogs} />
        )}

        {activeTab === "permanent" && (
          <PermanentVehiclesPanel isAdmin={true} onChanged={fetchLogs} setToast={setToast} />
        )}

        {activeTab === "apikeys" && (
          <div className="panel">
            <div className="panel-header">
              <h3 style={{ display: "flex", alignItems: "center", gap: "8px" }}><KeyIcon size={18} /> Hardware API Keys</h3>
              <button className="btn btn-primary btn-sm" onClick={() => { setShowCreateForm(!showCreateForm); setNewApiKey(null); }} style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
                {showCreateForm ? "Cancel" : <><KeyIcon size={14} /> Generate New Key</>}
              </button>
            </div>

            {showCreateForm && (
              <form className="create-form" onSubmit={handleCreateApiKey}>
                <div className="form-group">
                  <label>Description (e.g. "Main Gate Raspberry Pi") *</label>
                  <input value={apiKeyDescription} onChange={(e) => setApiKeyDescription(e.target.value)} required />
                </div>
                <button type="submit" className="btn btn-primary" disabled={!apiKeyDescription.trim()}>Generate Key</button>
              </form>
            )}

            {newApiKey && (
              <div className="alert alert-warning" style={{ marginTop: "15px", display: "flex", flexDirection: "column", gap: "10px" }}>
                <strong style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                  <AlertTriangleIcon size={16} /> IMPORTANT: Copy your new API key now!
                </strong>
                <p>For your security, this key will never be shown again.</p>
                <code style={{ background: "#fff", padding: "10px", borderRadius: "var(--radius)", fontSize: "1.1rem", border: "1px solid var(--border)", userSelect: "all" }}>
                  {newApiKey}
                </code>
              </div>
            )}

            <div className="data-table-container" style={{ marginTop: "20px" }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Description</th>
                    <th>Created At</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {apiKeys.length === 0 ? (
                    <tr><td colSpan="5" style={{ textAlign: "center", padding: "20px" }}>No API keys generated yet.</td></tr>
                  ) : (
                    apiKeys.map((k) => (
                      <tr key={k.id}>
                        <td>{k.id}</td>
                        <td><strong>{k.description}</strong></td>
                        <td>{formatDateTime(k.created_at)}</td>
                        <td>{k.is_active ? <span className="badge badge-approved">ACTIVE</span> : <span className="badge badge-expired">REVOKED</span>}</td>
                        <td><button className="btn btn-danger btn-sm" onClick={() => handleRevokeApiKey(k.id)}>Revoke</button></td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
