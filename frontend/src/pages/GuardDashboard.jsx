import { useState, useRef, useEffect, useMemo, useDeferredValue, lazy, Suspense } from "react";
import API, { resolveAssetUrl } from "../api";
import Navbar from "../components/Navbar";
import Toast from "../components/Toast";
import CampusSketchBG from "../components/CampusSketchBG";
import { formatDateTime, formatTimeOnly, formatPassId, getPresetDateRange } from "../utils/datetime";
import { exportToCSV } from "../utils/exportCsv";
import CampusVehicleStats from "../components/CampusVehicleStats";

const PrintablePassModal = lazy(() => import("../components/PrintablePassModal"));
const ANPRScannerSegment = lazy(() => import("../components/ANPRScannerSegment"));
const RfidRegistryPanel = lazy(() => import("../components/RfidRegistryPanel"));
const PermanentVehiclesPanel = lazy(() => import("../components/PermanentVehiclesPanel"));
const GuardSettingsPanel = lazy(() => import("../components/GuardSettingsPanel"));
import {
  KeyboardIcon,
  SearchIcon,
  SortIcon,
  CameraIcon,
  StopIcon,
  VehicleEntryIcon,
  VehicleExitIcon,
  ExportIcon,
  RefreshIcon,
  QrTicketIcon,
  LogsIcon,
  FilterIcon,
  FolderIcon,
  ClipboardIcon,
  CheckCircleIcon,
  XCircleIcon,
  CalendarIcon,
  ClockIcon,
  PrinterIcon,
  CarPlateIcon,
  CpuIcon,
  SettingsIcon,
} from "../components/Icons";

export default function GuardDashboard() {
  const [scanResult, setScanResult] = useState(null);
  const [printPass, setPrintPass] = useState(null);
  const [lastSource, setLastSource] = useState(null); // 'qr' or 'manual'
  const [scanning, setScanning] = useState(false);
  const [manualToken, setManualToken] = useState("");
  const [error, setError] = useState("");
  const [toast, setToast] = useState({ message: "", type: "info" });
  const [searchQuery, setSearchQuery] = useState("");
  const [sortOrder, setSortOrder] = useState("date_desc"); // 'date_desc', 'date_asc', 'name_asc', 'name_desc'
  const [statusFilter, setStatusFilter] = useState("all"); // 'all', 'in_campus', 'not_inside', 'exited', 'expired'
  const [actionFilter, setActionFilter] = useState("all"); // 'all', 'entry', 'exit'
  const [methodFilter, setMethodFilter] = useState("all"); // 'all', 'rfid', 'anpr', 'qr', 'manual'
  
  // Date Range & Time Filter state
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [datePreset, setDatePreset] = useState("all"); // 'all', 'today', 'yesterday', 'last7', 'custom'
  const [action, setAction] = useState("entry");
  const scannerRef = useRef(null);
  const html5QrCodeRef = useRef(null);
  const fileQrCodeRef = useRef(null);
  const isProcessingScanRef = useRef(false);
  const isVerifyingRef = useRef(false);

  // Manual vehicle entry form state
  const [manualVehicle, setManualVehicle] = useState("");
  const [manualVisitor, setManualVisitor] = useState("");
  const [manualFlat, setManualFlat] = useState("");
  const [manualPurpose, setManualPurpose] = useState("");
  const [loadingManual, setLoadingManual] = useState(false);
  const [verifying, setVerifying] = useState(false);

  // Today's lists state
  const [todayPasses, setTodayPasses] = useState([]);
  const [todayLogs, setTodayLogs] = useState([]);
  const [pendingGateScans, setPendingGateScans] = useState([]);
  const [resolvingScanId, setResolvingScanId] = useState(null);
  const [activeTab, setActiveTab] = useState("scanner"); // "scanner", "passes", "logs"
  const [insideRfidPasses, setInsideRfidPasses] = useState([]);
  const [visiblePassesCount, setVisiblePassesCount] = useState(10);
  const [visibleLogsCount, setVisibleLogsCount] = useState(10);

  // Sorting helper
  const sortData = (list) => {
    return [...list].sort((a, b) => {
      const aId = a.id || 0;
      const bId = b.id || 0;

      const aName = (a.visitor_name || a.vehicle_number || a.visitor_pass?.visitor_name || a.visitor_pass?.vehicle_number || "").toLowerCase();
      const bName = (b.visitor_name || b.vehicle_number || b.visitor_pass?.visitor_name || b.visitor_pass?.vehicle_number || "").toLowerCase();

      const aDate = new Date(a.timestamp || a.created_at || a.expires_at || 0).getTime();
      const bDate = new Date(b.timestamp || b.created_at || b.expires_at || 0).getTime();

      if (sortOrder === "id_asc") return aId - bId;
      if (sortOrder === "id_desc") return bId - aId;
      if (sortOrder === "name_asc") return aName.localeCompare(bName);
      if (sortOrder === "name_desc") return bName.localeCompare(aName);
      if (sortOrder === "date_desc") return bDate - aDate;
      if (sortOrder === "date_asc") return aDate - bDate;
      return 0;
    });
  };

  const renderStatusBadge = (status) => {
    const map = {
      not_inside: { label: "Pass Created (Not Inside)", badge: "badge-not_inside" },
      approved: { label: "Pass Created (Not Inside)", badge: "badge-not_inside" },
      pending: { label: "Pass Created (Not Inside)", badge: "badge-not_inside" },
      in_campus: { label: "In Campus", badge: "badge-in_campus" },
      used: { label: "In Campus", badge: "badge-in_campus" },
      exited: { label: "Vehicle Exited Campus", badge: "badge-exited" },
      expired: { label: "Pass Expired", badge: "badge-expired" },
    };
    const item = map[status] || { label: status?.toUpperCase() || "UNKNOWN", badge: "badge-pending" };
    return <span className={`badge ${item.badge}`}>{item.label}</span>;
  };

  useEffect(() => {
    fetchTodayData();
    return () => {
      stopScanner();
    };
  }, []);

  const handleExportPasses = () => {
    exportToCSV("today_approved_passes.csv", filteredPasses, [
      { label: "Pass ID", accessor: (r) => formatPassId(r.id) },
      { label: "Visitor Name", accessor: "visitor_name" },
      { label: "Vehicle Number", accessor: (r) => r.vehicle_number || "N/A" },
      { label: "Purpose", accessor: (r) => r.purpose || "N/A" },
      { label: "Host / Student / Dept", accessor: (r) => r.resident?.full_name || "N/A" },
      { label: "Roll No / Dept / Flat", accessor: (r) => r.resident?.flat_number || "N/A" },
      { label: "Pass Status", accessor: "status" },
      { label: "Expires Date & Time", accessor: (r) => formatDateTime(r.expires_at) },
    ]);
    setToast({ message: "Exported today's passes to CSV", type: "success" });
  };

  const handleExportLogs = () => {
    exportToCSV("today_vehicle_logs.csv", filteredLogs, [
      { label: "Log ID", accessor: "id" },
      { label: "Pass ID", accessor: (r) => r.visitor_pass?.id ? formatPassId(r.visitor_pass.id) : "N/A" },
      { label: "Gate Action", accessor: (r) => r.action.toUpperCase() },
      { label: "Vehicle Number", accessor: (r) => r.visitor_pass?.vehicle_number || "N/A" },
      { label: "Visitor Name", accessor: (r) => r.visitor_pass?.visitor_name || "N/A" },
      { label: "Purpose of Visit", accessor: (r) => r.visitor_pass?.purpose || "N/A" },
      { label: "Host / Student / Dept", accessor: (r) => r.visitor_pass?.resident?.full_name || r.owner_role || "N/A" },
      { label: "Roll No / Dept / Flat", accessor: (r) => r.visitor_pass?.resident?.flat_number || "N/A" },
      { label: "Logged By Guard", accessor: (r) => r.guard?.full_name || "N/A" },
      { label: "Timestamp", accessor: (r) => formatDateTime(r.timestamp) },
    ]);
    setToast({ message: "Exported today's activity logs to CSV", type: "success" });
  };

  const fetchTodayData = async (
    customFrom = fromDate,
    customTo = toDate,
    customPreset = datePreset
  ) => {
    try {
      const params = {};
      if (customFrom) params.from_date = new Date(customFrom).toISOString();
      if (customTo) params.to_date = new Date(customTo).toISOString();
      if (!customFrom && !customTo && customPreset === "all") {
        params.all_time = true;
      }

      const [passesRes, logsRes, rfidRes, permRes] = await Promise.all([
        API.get("/api/qr/today-passes", { params }),
        API.get("/api/qr/today-logs", { params }),
        API.get("/api/rfid/tags").catch(() => ({ data: [] })),
        API.get("/api/permanent-vehicles").catch(() => ({ data: [] })),
      ]);
      setTodayPasses(passesRes.data);
      setTodayLogs(logsRes.data);
      const rfidTags = Array.isArray(rfidRes?.data) ? rfidRes.data : [];
      const permVehicles = Array.isArray(permRes?.data) ? permRes.data : [];
      const mergedInside = [];
      const seenPlates = new Set();

      rfidTags
        .filter((t) => (t.last_status || "").toLowerCase() === "inside")
        .forEach((t) => {
          const plate = (t.vehicle_number || "").toUpperCase();
          if (plate) seenPlates.add(plate);
          mergedInside.push({
            id: -t.id,
            _tagUid: t.tag_uid,
            qr_token: `RFID-${t.tag_uid}`,
            visitor_name: `${t.owner_name} (RFID: ${t.tag_uid})`,
            vehicle_number: t.vehicle_number,
            purpose: `Pre-Registered ${t.role_label || "RFID"}`,
            status: "in_campus",
            created_at: t.last_scanned_at || t.created_at,
            expires_at: null,
            resident: { full_name: t.owner_name, flat_number: t.flat_or_dept || "RFID Tag" },
          });
        });

      permVehicles
        .filter((pv) => (pv.last_status || "").toLowerCase() === "inside")
        .forEach((pv) => {
          const plate = (pv.vehicle_number || "").toUpperCase();
          if (plate && seenPlates.has(plate)) return;
          if (plate) seenPlates.add(plate);
          const roleName = (pv.owner_role || "parent").toUpperCase();
          mergedInside.push({
            id: -100000 - pv.id,
            _permId: pv.id,
            qr_token: `PERM-${pv.id}`,
            visitor_name: `${pv.owner_name || "Owner"} (Permanent ${roleName})`,
            vehicle_number: pv.vehicle_number,
            purpose: `Verified Permanent Vehicle (${roleName})`,
            status: "in_campus",
            created_at: pv.last_scanned_at || pv.created_at,
            expires_at: pv.valid_until || null,
            resident: {
              full_name: pv.owner_name || "Owner",
              flat_number: pv.student_or_dept || pv.flat_number || roleName,
            },
          });
        });

      setInsideRfidPasses(mergedInside);
      setVisiblePassesCount(10);
      setVisibleLogsCount(10);
    } catch (err) {
      console.error("Failed to fetch today guard data:", err);
    }
  };

  const fetchPendingGateScans = async () => {
    try {
      const res = await API.get("/api/gate-qr/pending");
      setPendingGateScans(Array.isArray(res.data) ? res.data : []);
    } catch {
      // Ignore transient polling errors
    }
  };

  useEffect(() => {
    const tick = () => {
      if (!document.hidden) fetchPendingGateScans();
    };
    tick();
    const timer = setInterval(tick, 2500);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);

  const handleResolveGateQr = async (scan, approve) => {
    setResolvingScanId(scan.id);
    try {
      const actionType = (scan.pass_status === "in_campus" || scan.pass_status === "used") ? "exit" : "entry";
      const res = await API.post(`/api/gate-qr/${scan.id}/resolve`, {
        approve,
        action: actionType,
      });
      const d = res.data || {};
      if (approve && d.approved !== false) {
        API.post("/api/anpr/gate-open", {
          action: actionType,
          vehicle_number: scan.vehicle_number || "",
          source: "gate_qr",
        }).catch(() => {});
      }
      setToast({
        message: d.message || (approve ? "Gate QR approved!" : "Gate QR rejected."),
        type: approve && d.approved ? "success" : "error",
      });
      setPendingGateScans((prev) => prev.filter((s) => s.id !== scan.id));
      await fetchTodayData();
    } catch (err) {
      setToast({
        message: err.response?.data?.detail || "Failed to process GateCam QR scan",
        type: "error",
      });
    } finally {
      setResolvingScanId(null);
    }
  };

  const handleMarkExit = async (passObj) => {
    try {
      let ok = false;
      let msg = "Vehicle marked as EXITED";
      let updatedPass = null;

      const tokenStr = String(passObj.qr_token || "");
      if (passObj._permId || tokenStr.startsWith("PERM-")) {
        const permId = passObj._permId || parseInt(tokenStr.replace("PERM-", ""), 10);
        const res = await API.post(`/api/permanent-vehicles/${permId}/log-access`, {
          action: "exit",
          access_method: "manual",
        });
        ok = Boolean(res.data?.valid ?? true);
        msg = res.data?.message || `Permanent vehicle ${passObj.vehicle_number || ""} marked as EXITED`;
      } else if (passObj._tagUid || tokenStr.startsWith("RFID-")) {
        const tagUid = passObj._tagUid || tokenStr.replace("RFID-", "");
        const res = await API.post("/api/rfid/verify", {
          tag_uid: tagUid,
          action: "exit",
        });
        ok = Boolean(res.data?.granted);
        msg = res.data?.message || `RFID vehicle ${passObj.vehicle_number || ""} marked as EXITED`;
      } else {
        const res = await API.post(`/api/qr/passes/${passObj.id}/mark-exit`);
        ok = Boolean(res.data?.valid);
        msg = res.data?.message || msg;
        updatedPass = res.data?.visitor_pass || null;
      }

      if (ok) {
        API.post("/api/anpr/gate-open", {
          action: "exit",
          vehicle_number: passObj.vehicle_number || "",
          source: "manual_exit",
        }).catch(() => {});
        setToast({ message: msg, type: "success" });
        if (printPass?.id === passObj.id && updatedPass) {
          setPrintPass(updatedPass);
        }
        await fetchTodayData();
      } else {
        setToast({ message: msg || "Could not mark exit", type: "error" });
      }
    } catch (err) {
      setToast({
        message: err.response?.data?.detail || "Failed to mark vehicle as exited",
        type: "error",
      });
    }
  };

  const startScanner = async () => {
    setError("");
    setScanResult(null);
    setScanning(true);
    isProcessingScanRef.current = false;

    try {
      const { Html5Qrcode } = await import("html5-qrcode");
      const html5QrCode = new Html5Qrcode("qr-reader");
      html5QrCodeRef.current = html5QrCode;

      await html5QrCode.start(
        { facingMode: "environment" },
        { fps: 10, qrbox: { width: 250, height: 250 } },
        async (decodedText) => {
          if (isProcessingScanRef.current) return;
          isProcessingScanRef.current = true;
          try {
            await html5QrCode.stop();
          } catch (e) {}
          setScanning(false);
          verifyToken(decodedText, 'qr');
        },
        () => {} // ignore scan errors
      );
    } catch (err) {
      setError("Camera access denied or unavailable. Use manual entry or file upload below.");
      setScanning(false);
    }
  };


  const stopScanner = async () => {
    if (html5QrCodeRef.current) {
      try {
        await html5QrCodeRef.current.stop();
      } catch (e) {
        // Scanner might already be stopped
      }
    }
    setScanning(false);
  };

  const verifyToken = async (token, source = 'qr') => {
    if (isVerifyingRef.current) return;
    isVerifyingRef.current = true;
    setError("");
    setScanResult(null);
    setVerifying(true);
    try {
      const res = await API.post("/api/qr/verify", { qr_token: token, action });
      setScanResult(res.data);
      if (res.data?.valid) {
        API.post("/api/anpr/gate-open", {
          action,
          vehicle_number: res.data?.visitor_pass?.vehicle_number || "",
          source,
        }).catch(() => {});
      }
      setLastSource(source);
      fetchTodayData(); // Refresh tables in real-time
    } catch (err) {
      setError(err.response?.data?.detail || "Verification failed");
    } finally {
      setVerifying(false);
      setTimeout(() => {
        isVerifyingRef.current = false;
      }, 800);
    }
  };

  const handleManualVerify = (e) => {
    e.preventDefault();
    if (manualToken.trim()) {
      verifyToken(manualToken.trim(), 'qr');
      setManualToken("");
    }
  };

  const processImageFile = async (file) => {
    setError("");
    setScanResult(null);
    try {
      const { Html5Qrcode } = await import("html5-qrcode");
      if (!fileQrCodeRef.current) {
        fileQrCodeRef.current = new Html5Qrcode("qr-file-helper");
      }
      const decodedText = await fileQrCodeRef.current.scanFile(file, true);
      fileQrCodeRef.current.clear();
      verifyToken(decodedText, 'qr');
    } catch (err) {
      setError("Could not read a valid QR code from that image. Please try another image file.");
    }
  };

  const handleFileUpload = (e) => {
    const file = e.target.files?.[0];
    if (file) {
      processImageFile(file);
    }
  };

  const handlePaste = (e) => {
    if (e) {
      e.stopPropagation();
    }
    const items = e.clipboardData?.files;
    if (items && items.length > 0) {
      const file = items[0];
      if (file.type.startsWith("image/")) {
        e.preventDefault();
        processImageFile(file);
      }
    }
  };


  const handleManualVehicleSubmit = async (e) => {
    e.preventDefault();
    if (loadingManual) return;
    if (!manualVehicle.trim() || !manualVisitor.trim()) {
      setError("Please provide at least Vehicle Number and Visitor Name.");
      return;
    }

    setError("");
    setScanResult(null);
    setLoadingManual(true);
    try {
      const res = await API.post("/api/qr/manual-entry", {
        vehicle_number: manualVehicle.trim().toUpperCase(),
        visitor_name: manualVisitor.trim(),
        flat_number: manualFlat.trim() || null,
        purpose: manualPurpose.trim() || "Manual Gate Entry",
        action: action,
      });
      setScanResult(res.data);
      setLastSource('manual');
      setManualVehicle("");
      setManualVisitor("");
      setManualFlat("");
      setManualPurpose("");
      fetchTodayData(); // Refresh tables in real-time
    } catch (err) {
      setError(err.response?.data?.detail || "Failed to log manual vehicle entry");
    } finally {
      setLoadingManual(false);
    }
  };


  const renderResultCard = () => {
    if (!scanResult) return null;
    return (
      <div className={`scan-result-container ${scanResult.valid ? "result-valid" : "result-invalid"}`}>
        <h3 style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          {scanResult.valid ? <CheckCircleIcon size={20} style={{ color: "var(--success)" }} /> : <XCircleIcon size={20} style={{ color: "var(--danger)" }} />} {scanResult.message}
        </h3>
        {scanResult.visitor_pass && (
          <>
            <div className="result-details">
              <div className="detail-row"><strong>Pass ID:</strong> <span className="pass-id-tag">{formatPassId(scanResult.visitor_pass.id)}</span></div>
              <div className="detail-row"><strong>Visitor:</strong> {scanResult.visitor_pass.visitor_name}</div>
              <div className="detail-row"><strong>Vehicle Number:</strong> <code>{scanResult.visitor_pass.vehicle_number || "Not specified"}</code></div>
              <div className="detail-row"><strong>Purpose:</strong> {scanResult.visitor_pass.purpose || "Not specified"}</div>
              <div className="detail-row"><strong>Vehicle Status:</strong> {renderStatusBadge(scanResult.visitor_pass.status)}</div>
              <div className="detail-row"><strong>Host / Parent / Faculty:</strong> {scanResult.visitor_pass.resident?.full_name || "—"} ({scanResult.visitor_pass.resident?.flat_number || "Gate"})</div>
              <div className="detail-row"><strong>Expires / Valid Until:</strong> {formatDateTime(scanResult.visitor_pass.expires_at)}</div>
            </div>

            {scanResult.visitor_pass.qr_image_path && (
              <div className="qr-pass-display-box" style={{ marginTop: "16px", padding: "16px", background: "var(--bg-input)", borderRadius: "var(--radius)", textAlign: "center", border: "1px solid var(--border)" }}>
                <h4 style={{ margin: "0 0 6px 0", fontSize: "0.95rem", color: "var(--text)", display: "flex", alignItems: "center", justifyContent: "center", gap: "6px" }}>
                  <QrTicketIcon size={18} /> Gate Pass QR Code (Generated for Exit Verification)
                </h4>
                <img
                  src={resolveAssetUrl(scanResult.visitor_pass.qr_image_path)}
                  alt="Gate Pass QR Code"
                  style={{ width: "160px", height: "160px", margin: "10px auto", display: "block", borderRadius: "8px", border: "2px solid var(--border)", background: "#fff", padding: "4px" }}
                />
                <p style={{ fontSize: "0.8rem", color: "var(--text-muted)", margin: "4px 0 0 0" }}>
                  Pass Token UUID: <code>{scanResult.visitor_pass.qr_token}</code>
                </p>
              </div>
            )}

            <div style={{ marginTop: "16px", textAlign: "center" }}>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setPrintPass(scanResult.visitor_pass)}
                style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}
              >
                <PrinterIcon size={16} /> Print Gate Pass / PDF
              </button>
            </div>
          </>
        )}
      </div>
    );
  };

  const applyDatePreset = (preset) => {
    setDatePreset(preset);
    const { fromDate: nextFrom, toDate: nextTo } = getPresetDateRange(preset);

    setFromDate(nextFrom);
    setToDate(nextTo);
    fetchTodayData(nextFrom, nextTo, preset);
  };

  const resetAllFilters = () => {
    setSearchQuery("");
    setStatusFilter("all");
    setActionFilter("all");
    setDatePreset("all");
    setFromDate("");
    setToDate("");
    setSortOrder("date_desc");

    fetchTodayData("", "", "all");
  };

  const handleSelectInsideVehicles = () => {
    setActiveTab("passes");
    setStatusFilter("in_campus");
    applyDatePreset("all");
    setTimeout(() => {
      document.querySelector(".panel")?.scrollIntoView({ behavior: "smooth" });
    }, 100);
  };

  const handleSelectVisitedVehicles = () => {
    setActiveTab("logs");
    setActionFilter("all");
    applyDatePreset("today");
    setTimeout(() => {
      document.querySelector(".panel")?.scrollIntoView({ behavior: "smooth" });
    }, 100);
  };

  const handleSelectTodayPasses = () => {
    setActiveTab("passes");
    setStatusFilter("all");
    setDatePreset("today");
    applyDatePreset("today");
    setTimeout(() => {
      document.querySelector(".panel")?.scrollIntoView({ behavior: "smooth" });
    }, 100);
  };

  const handleSelectNotInsidePasses = () => {
    setActiveTab("passes");
    setStatusFilter("not_inside");
    applyDatePreset("all");
    setTimeout(() => {
      document.querySelector(".panel")?.scrollIntoView({ behavior: "smooth" });
    }, 100);
  };

  const deferredSearchQuery = useDeferredValue(searchQuery);

  const combinedPasses = useMemo(() => {
    if (statusFilter !== "in_campus" || insideRfidPasses.length === 0) return todayPasses;
    const existingPlates = new Set(
      todayPasses.filter((p) => p.status === "in_campus").map((p) => (p.vehicle_number || "").toUpperCase())
    );
    const extra = insideRfidPasses.filter((r) => !existingPlates.has((r.vehicle_number || "").toUpperCase()));
    return [...todayPasses, ...extra];
  }, [statusFilter, insideRfidPasses, todayPasses]);

  const filteredPasses = useMemo(() => {
    const q = deferredSearchQuery.toLowerCase().trim();
    return sortData(combinedPasses.filter((p) => {
      if (statusFilter !== "all" && p.status !== statusFilter) return false;
      if (!q) return true;
      const passIdStr = formatPassId(p.id).toLowerCase();
      const rawIdStr = String(p.id || "");
      return (
        passIdStr.includes(q) ||
        rawIdStr.includes(q) ||
        (p.visitor_name && p.visitor_name.toLowerCase().includes(q)) ||
        (p.vehicle_number && p.vehicle_number.toLowerCase().includes(q)) ||
        (p.purpose && p.purpose.toLowerCase().includes(q)) ||
        (p.resident?.full_name && p.resident.full_name.toLowerCase().includes(q)) ||
        (p.resident?.flat_number && p.resident.flat_number.toLowerCase().includes(q)) ||
        (p.status && p.status.toLowerCase().includes(q))
      );
    }));
  }, [combinedPasses, statusFilter, deferredSearchQuery, sortOrder]);

  const filteredLogs = useMemo(() => {
    const q = deferredSearchQuery.toLowerCase().trim();
    return sortData(todayLogs.filter((log) => {
      if (actionFilter !== "all" && log.action !== actionFilter) return false;
      if (methodFilter !== "all" && (log.access_method || "qr") !== methodFilter) return false;
      if (!q) return true;
      const passIdStr = log.visitor_pass?.id ? formatPassId(log.visitor_pass.id).toLowerCase() : "";
      const rawPassIdStr = log.visitor_pass?.id ? String(log.visitor_pass.id) : "";
      return (
        passIdStr.includes(q) ||
        rawPassIdStr.includes(q) ||
        (log.action && log.action.toLowerCase().includes(q)) ||
        (log.visitor_pass?.vehicle_number && log.visitor_pass.vehicle_number.toLowerCase().includes(q)) ||
        (log.visitor_pass?.visitor_name && log.visitor_pass.visitor_name.toLowerCase().includes(q)) ||
        (log.visitor_pass?.resident?.full_name && log.visitor_pass.resident.full_name.toLowerCase().includes(q)) ||
        (log.visitor_pass?.resident?.flat_number && log.visitor_pass.resident.flat_number.toLowerCase().includes(q)) ||
        (log.guard?.full_name && log.guard.full_name.toLowerCase().includes(q))
      );
    }));
  }, [todayLogs, actionFilter, methodFilter, deferredSearchQuery, sortOrder]);

  const displayedPasses = useMemo(() => filteredPasses.slice(0, visiblePassesCount), [filteredPasses, visiblePassesCount]);
  const displayedLogs = useMemo(() => filteredLogs.slice(0, visibleLogsCount), [filteredLogs, visibleLogsCount]);

  return (
    <>
      <CampusSketchBG />
      <Navbar />
      <Toast message={toast.message} type={toast.type} onClose={() => setToast({ message: "", type: "info" })} />

      <div className="dashboard" onPaste={handlePaste}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "16px" }}>
          <h2 style={{ margin: 0 }}>Gate Guard Terminal</h2>
        </div>

        {error && <div className="alert alert-error">{error}</div>}

        {/* Top Campus Vehicle Statistics Overview (Click any card to view respective passes/logs) */}
        <CampusVehicleStats
          refreshTrigger={todayLogs.length + todayPasses.length}
          onSelectInside={handleSelectInsideVehicles}
          onSelectNotInside={handleSelectNotInsidePasses}
          onSelectVisited={handleSelectVisitedVehicles}
          onSelectPasses={handleSelectTodayPasses}
        />

        {/* Live GateCam QR Scans Awaiting Guard Approval */}
        {pendingGateScans.length > 0 && (
          <div
            className="panel"
            style={{
              marginBottom: "18px",
              border: "2px solid var(--primary, #a81b34)",
              background: "rgba(168, 27, 52, 0.04)",
              padding: "16px",
              borderRadius: "var(--radius)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px", flexWrap: "wrap", gap: "8px" }}>
              <h3 style={{ margin: 0, display: "flex", alignItems: "center", gap: "8px", color: "var(--primary, #a81b34)" }}>
                <QrTicketIcon size={18} /> Incoming GateCam QR Scans ({pendingGateScans.length})
              </h3>
              <span className="text-muted" style={{ fontSize: "0.8rem" }}>
                Scanned by GateCam mobile • Approve or reject gate access
              </span>
            </div>
            <div style={{ display: "grid", gap: "10px" }}>
              {pendingGateScans.map((scan) => {
                const isExit = scan.pass_status === "in_campus" || scan.pass_status === "used";
                const isExpired = scan.pass_status === "expired";
                return (
                  <div
                    key={scan.id}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: "12px",
                      padding: "12px 14px",
                      borderRadius: "10px",
                      background: "var(--bg-card)",
                      border: "1px solid var(--border)",
                    }}
                  >
                    <div>
                      <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                        <code style={{ fontWeight: 700, fontSize: "0.95rem" }}>{scan.vehicle_number || "NO PLATE"}</code>
                        <strong>{scan.visitor_name || "Visitor"}</strong>
                        <span className={`badge ${isExpired ? "badge-expired" : isExit ? "badge-approved" : "badge-not_inside"}`}>
                          {(scan.pass_status || "not_inside").replace("_", " ").toUpperCase()}
                        </span>
                      </div>
                      <div className="text-muted" style={{ fontSize: "0.82rem", marginTop: "4px" }}>
                        Purpose: {scan.purpose || "Visit"} • Device: {scan.scanned_by_device} • {formatTimeOnly(scan.created_at)}
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: "8px" }}>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={resolvingScanId === scan.id}
                        onClick={() => handleResolveGateQr(scan, true)}
                      >
                        {resolvingScanId === scan.id ? "Processing..." : isExit ? "Approve Exit" : "Approve Entry"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        disabled={resolvingScanId === scan.id}
                        onClick={() => handleResolveGateQr(scan, false)}
                      >
                        Reject
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Dashboard Section Navigation Tabs */}
        <div className="tabs">
          <button
            className={`tab ${activeTab === "scanner" ? "active" : ""}`}
            onClick={() => setActiveTab("scanner")}
            style={{ display: "flex", alignItems: "center", gap: "6px" }}
          >
            <CameraIcon size={16} /> Gate Scanner & Manual Entry
          </button>
          <button
            className={`tab ${activeTab === "anpr" ? "active" : ""}`}
            onClick={() => setActiveTab("anpr")}
            style={{ display: "flex", alignItems: "center", gap: "6px" }}
          >
            <CarPlateIcon size={16} /> ANPR Plate Recognition
          </button>
          <button
            className={`tab ${activeTab === "passes" ? "active" : ""}`}
            onClick={() => setActiveTab("passes")}
            style={{ display: "flex", alignItems: "center", gap: "6px" }}
          >
            <QrTicketIcon size={16} /> Approved Passes ({filteredPasses.length})
          </button>
          <button
            className={`tab ${activeTab === "logs" ? "active" : ""}`}
            onClick={() => setActiveTab("logs")}
            style={{ display: "flex", alignItems: "center", gap: "6px" }}
          >
            <LogsIcon size={16} /> Entry / Exit Logs ({filteredLogs.length})
          </button>
          <button
            className={`tab ${activeTab === "rfid" ? "active" : ""}`}
            onClick={() => setActiveTab("rfid")}
            style={{ display: "flex", alignItems: "center", gap: "6px" }}
          >
            <QrTicketIcon size={16} /> RFID Registry
          </button>
          <button
            className={`tab ${activeTab === "permanent" ? "active" : ""}`}
            onClick={() => setActiveTab("permanent")}
            style={{ display: "flex", alignItems: "center", gap: "6px" }}
          >
            <QrTicketIcon size={16} /> Permanent Vehicles
          </button>
          <button
            className={`tab ${activeTab === "settings" ? "active" : ""}`}
            onClick={() => setActiveTab("settings")}
            style={{ display: "flex", alignItems: "center", gap: "6px" }}
          >
            <SettingsIcon size={16} /> Settings
          </button>
        </div>

        {/* Tab 1: Gate Scanner & Manual Entry */}
        {activeTab === "scanner" && (
          <>
            {/* Scan & Verification Panel */}
            <div className="panel">
              <h3 style={{ display: "flex", alignItems: "center", gap: "8px" }}><SearchIcon size={18} /> Scan / Upload Visitor QR Code</h3>

              <div className="scan-controls">
                <div className="gate-action-toggle-group">
                  <label className="gate-action-label">Gate Action</label>
                  <div className="gate-action-buttons">
                    <button
                      type="button"
                      className={`btn-action-toggle ${action === "entry" ? "active-entry" : ""}`}
                      onClick={() => setAction("entry")}
                      style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}
                    >
                      <VehicleEntryIcon size={16} /> Vehicle Entry
                    </button>
                    <button
                      type="button"
                      className={`btn-action-toggle ${action === "exit" ? "active-exit" : ""}`}
                      onClick={() => setAction("exit")}
                      style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}
                    >
                      <VehicleExitIcon size={16} /> Vehicle Exit
                    </button>
                  </div>
                </div>

                {!scanning ? (
                  <button className="btn btn-primary" onClick={startScanner} style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                    <CameraIcon size={18} /> Start Live Camera Scanner
                  </button>
                ) : (
                  <button className="btn btn-danger" onClick={stopScanner} style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                    <StopIcon size={18} /> Stop Camera Scanner
                  </button>
                )}
              </div>

              <div id="qr-reader" className="qr-scanner-box"></div>
              <div id="qr-file-helper" style={{ display: "none" }}></div>

              <div className="qr-methods">
                <div className="qr-method-card">
                  <h4 style={{ display: "flex", alignItems: "center", gap: "6px" }}><FolderIcon size={16} /> Select QR Image File</h4>
                  <p className="method-desc">Choose a saved QR image (`.png`, `.jpg`, `.jpeg`) from device:</p>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleFileUpload}
                    className="file-input"
                  />
                </div>

                <div className="qr-method-card">
                  <h4 style={{ display: "flex", alignItems: "center", gap: "6px" }}><ClipboardIcon size={16} /> Paste Image from Clipboard</h4>
                  <p className="method-desc">Press <strong>Ctrl + V</strong> (or <strong>Cmd + V</strong>) anywhere, or click below:</p>
                  <div className="paste-zone" tabIndex="0" onPaste={handlePaste}>
                    <span>Click & Press Ctrl+V to paste QR image</span>
                  </div>
                </div>

                <div className="qr-method-card">
                  <h4 style={{ display: "flex", alignItems: "center", gap: "6px" }}><KeyboardIcon size={16} /> Manual Token UUID String</h4>
                  <p className="method-desc">Enter raw QR UUID token string:</p>
                  <form onSubmit={handleManualVerify} className="form-row">
                    <input
                      type="text"
                      value={manualToken}
                      onChange={(e) => setManualToken(e.target.value)}
                      placeholder="e.g. e75baca1-d421-4191..."
                      className="flex-grow"
                    />
                    <button type="submit" className="btn btn-primary" disabled={verifying || !manualToken.trim()}>
                      {verifying ? "Verifying..." : "Verify"}
                    </button>
                  </form>
                </div>
              </div>

              {/* QR Scan Result Banner rendered immediately inside the QR section */}
              {lastSource === 'qr' && renderResultCard()}
            </div>

            {/* Quick Switch Banner to ANPR Model Segment */}
            <div style={{ margin: "16px 0", padding: "12px 18px", background: "rgba(168, 27, 52, 0.05)", border: "1px dashed var(--border)", borderRadius: "var(--radius)", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                <CarPlateIcon size={22} style={{ color: "var(--primary)" }} />
                <div>
                  <span style={{ fontSize: "0.875rem", fontWeight: 700, display: "block" }}>Prefer Automated Number Plate Recognition (ANPR)?</span>
                  <span style={{ fontSize: "0.8rem", color: "var(--text-muted)" }}>Let the ANPR model detect and fetch vehicle license plates directly from camera feeds.</span>
                </div>
              </div>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => setActiveTab("anpr")}
                style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "0.8rem" }}
              >
                <CpuIcon size={14} /> Open ANPR Model Segment
              </button>
            </div>

            {/* Manual Vehicle Entry Panel */}
            <div className="panel">
              <h3 style={{ display: "flex", alignItems: "center", gap: "8px" }}><VehicleEntryIcon size={20} /> Manual Vehicle Entry / Register</h3>
              <p className="method-desc" style={{ marginBottom: "16px" }}>
                Use this section for walk-in visitors or vehicles arriving without a pre-generated QR code pass.
              </p>

              {(() => {
                const isManualEntryDisabled = loadingManual || !manualVehicle.trim() || !manualVisitor.trim() || !(/^[A-Z0-9\s-]{4,15}$/i.test(manualVehicle.trim()));

                return (
                  <form onSubmit={handleManualVehicleSubmit} className="create-form">
                    <div className="form-row">
                      <div className="form-group">
                        <label>
                          Vehicle Number <span style={{ color: "var(--primary)", fontWeight: "bold" }}>*</span>
                        </label>
                        <input
                          type="text"
                          value={manualVehicle}
                          onChange={(e) => setManualVehicle(e.target.value.toUpperCase())}
                          placeholder="e.g. MH14DX5842"
                          required
                        />
                        {manualVehicle && (
                          <small style={{ color: (/^[A-Z0-9\s-]{4,15}$/i.test(manualVehicle.trim())) ? "var(--success)" : "var(--danger)", fontSize: "0.8rem", marginTop: "4px", display: "inline-flex", alignItems: "center", gap: "4px" }}>
                            {(/^[A-Z0-9\s-]{4,15}$/i.test(manualVehicle.trim())) ? (
                              <>
                                <CheckCircleIcon size={13} /> Valid vehicle license plate format
                              </>
                            ) : "Format should be e.g. MH14DX5842 or KA01AB1234"}
                          </small>
                        )}
                      </div>
                      <div className="form-group">
                        <label>
                          Visitor Name <span style={{ color: "var(--primary)", fontWeight: "bold" }}>*</span>
                        </label>
                        <input
                          type="text"
                          value={manualVisitor}
                          onChange={(e) => setManualVisitor(e.target.value)}
                          placeholder="e.g. Suresh Kumar"
                          required
                        />
                      </div>
                    </div>

                    <div className="form-row">
                      <div className="form-group">
                        <label>
                          Flat / Unit Number <span style={{ color: "var(--text-muted)", fontSize: "0.8rem", fontWeight: "normal" }}>(Optional)</span>
                        </label>
                        <input
                          type="text"
                          value={manualFlat}
                          onChange={(e) => setManualFlat(e.target.value)}
                          placeholder="e.g. A-101 (Optional)"
                        />
                      </div>
                      <div className="form-group">
                        <label>
                          Purpose <span style={{ color: "var(--text-muted)", fontSize: "0.8rem", fontWeight: "normal" }}>(Optional)</span>
                        </label>
                        <input
                          type="text"
                          value={manualPurpose}
                          onChange={(e) => setManualPurpose(e.target.value)}
                          placeholder="e.g. Delivery, Maintenance, Guest"
                        />
                      </div>
                    </div>

                    <button type="submit" className="btn btn-primary" disabled={isManualEntryDisabled} style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                      <VehicleEntryIcon size={16} /> {loadingManual ? "Logging..." : `Log Manual Vehicle ${action.toUpperCase()}`}
                    </button>

                  </form>
                );
              })()}

              {/* Manual Entry Result Banner rendered immediately inside the Manual Entry section */}
              {lastSource === 'manual' && renderResultCard()}
            </div>
          </>
        )}

        {/* Tab: Automated Number Plate Recognition (ANPR Model) */}
        {activeTab === "anpr" && (
          <Suspense fallback={<p className="empty-state">Loading ANPR terminal...</p>}>
            <ANPRScannerSegment
              onLogComplete={fetchTodayData}
              setToast={setToast}
              setPrintPass={setPrintPass}
              defaultAction={action}
            />
          </Suspense>
        )}

        {/* Tab 2: Today's Approved Visitor Passes */}
        {activeTab === "passes" && (
          <div className="panel">
            <div className="panel-header">
              <h3 style={{ display: "flex", alignItems: "center", gap: "8px" }}><QrTicketIcon size={20} /> Approved Visitor Passes</h3>
              <div style={{ display: "flex", gap: "8px" }}>
                <button className="btn btn-outline btn-sm" onClick={handleExportPasses} style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}><ExportIcon size={14} /> Export CSV</button>
                <button className="btn btn-outline btn-sm" onClick={fetchTodayData} style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}><RefreshIcon size={14} /> Refresh</button>
              </div>
            </div>

            <div style={{ background: "var(--bg-card)", border: "1px solid var(--border)", borderRadius: "var(--radius)", padding: "16px", marginBottom: "20px" }}>
              <div style={{ display: "flex", gap: "12px", alignItems: "center", marginBottom: "12px", flexWrap: "wrap" }}>
                <div className="search-filter-box" style={{ flex: 1, minWidth: "240px", marginBottom: 0 }}>
                  <SearchIcon className="search-icon" size={16} />
                  <input
                    type="text"
                    className="search-input"
                    placeholder="Search passes by visitor name, vehicle number, parent/faculty, roll no/dept..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <label style={{ fontSize: "0.85rem", color: "var(--text-muted)", fontWeight: 600, whiteSpace: "nowrap", display: "flex", alignItems: "center", gap: "4px" }}>
                    <FilterIcon size={16} /> Filter Status:
                  </label>
                  <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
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
                    <option value="all">All Statuses</option>
                    <option value="in_campus">In Campus Only</option>
                    <option value="not_inside">Not Inside (Pass Created)</option>
                    <option value="exited">Vehicle Exited Only</option>
                    <option value="expired">Pass Expired Only</option>
                  </select>
                </div>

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
                    <option value="date_desc">Time: Newest First</option>
                    <option value="date_asc">Time: Oldest First</option>
                    <option value="name_asc">Visitor / Vehicle: A to Z</option>
                    <option value="name_desc">Visitor / Vehicle: Z to A</option>
                  </select>
                </div>
              </div>

              {/* Date Presets & Date Range Search Bar */}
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

                  {(fromDate || toDate || searchQuery || statusFilter !== "all" || actionFilter !== "all" || datePreset !== "all") && (
                    <button type="button" className="btn btn-outline btn-sm" onClick={resetAllFilters} style={{ fontSize: "0.8rem" }}>
                      Clear Filters
                    </button>
                  )}
                  
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => fetchTodayData()} style={{ fontSize: "0.8rem", display: "flex", alignItems: "center", gap: "6px" }}>
                    <SearchIcon size={14} /> Apply Date Filter
                  </button>
                </div>
              </div>
            </div>

            {filteredPasses.length === 0 ? (
              <p className="empty-state">No matching visitor passes found.</p>
            ) : (
              <div className="data-table-container">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Pass ID</th>
                      <th>Visitor Name</th>
                      <th>Vehicle Number</th>
                      <th>Purpose</th>
                      <th>Host / Student / Dept</th>
                      <th>Pass Status</th>
                      <th>Expires Date & Time</th>
                      <th>Action / Pass</th>
                    </tr>
                  </thead>
                  <tbody>
                    {displayedPasses.map((p) => (
                      <tr
                        key={p.id}
                        style={{ cursor: "pointer" }}
                        onClick={() => setPrintPass(p)}
                        title="Click to view complete pass badge & details"
                      >
                        <td><span className="pass-id-tag">{formatPassId(p.id)}</span></td>
                        <td><strong>{p.visitor_name}</strong></td>
                        <td><code>{p.vehicle_number || "—"}</code></td>
                        <td>{p.purpose || "—"}</td>
                        <td>{p.resident?.full_name || "—"} ({p.resident?.flat_number || "Gate"})</td>
                        <td>{renderStatusBadge(p.status)}</td>
                        <td>{formatDateTime(p.expires_at)}</td>
                        <td>
                          <div style={{ display: "inline-flex", gap: "6px", flexWrap: "wrap" }}>
                            {(p.status === "in_campus" || p.status === "used") && (
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleMarkExit(p);
                                }}
                                title="Mark this vehicle as exited"
                              >
                                Mark Exit
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn btn-outline btn-sm"
                              onClick={(e) => { e.stopPropagation(); setPrintPass(p); }}
                              style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}
                              title="View & Print Pass Badge / PDF"
                            >
                              <PrinterIcon size={14} /> Print / PDF
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                
                {filteredPasses.length > visiblePassesCount && (
                  <div style={{ display: "flex", justifyContent: "center", gap: "12px", marginTop: "20px" }}>
                    <button className="btn btn-outline" onClick={() => setVisiblePassesCount(v => v + 10)}>
                      Show 10 More
                    </button>
                    <button className="btn btn-outline" onClick={() => setVisiblePassesCount(filteredPasses.length)}>
                      Show All {filteredPasses.length}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {activeTab === "rfid" && (
          <Suspense fallback={<p className="empty-state">Loading RFID registry...</p>}>
            <RfidRegistryPanel canManage={false} onLogUpdate={fetchTodayData} />
          </Suspense>
        )}

        {activeTab === "permanent" && (
          <Suspense fallback={<p className="empty-state">Loading permanent vehicles...</p>}>
            <PermanentVehiclesPanel isAdmin={false} onChanged={fetchTodayData} setToast={setToast} />
          </Suspense>
        )}

        {activeTab === "settings" && (
          <Suspense fallback={<p className="empty-state">Loading settings...</p>}>
            <GuardSettingsPanel setToast={setToast} />
          </Suspense>
        )}

        {/* Tab 3: Today's Entry / Exit Activity Logs */}
        {activeTab === "logs" && (
          <div className="panel">
            <div className="panel-header">
              <h3 style={{ display: "flex", alignItems: "center", gap: "8px" }}><LogsIcon size={20} /> Today's Vehicle Entry & Exit Activity Logs</h3>
              <div style={{ display: "flex", gap: "8px" }}>
                <button className="btn btn-outline btn-sm" onClick={handleExportLogs} style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}><ExportIcon size={14} /> Export CSV</button>
                <button className="btn btn-outline btn-sm" onClick={fetchTodayData} style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}><RefreshIcon size={14} /> Refresh</button>
              </div>
            </div>

            <div style={{ background: "var(--bg-card)", border: "1px solid var(--border)", borderRadius: "var(--radius)", padding: "16px", marginBottom: "20px" }}>
              <div style={{ display: "flex", gap: "12px", alignItems: "center", marginBottom: "12px", flexWrap: "wrap" }}>
                <div className="search-filter-box" style={{ flex: 1, minWidth: "240px", marginBottom: 0 }}>
                  <SearchIcon className="search-icon" size={16} />
                  <input
                    type="text"
                    className="search-input"
                    placeholder="Search logs by vehicle number, visitor name, gate action, guard..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                </div>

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
                    <option value="date_desc">Logged: Newest First</option>
                    <option value="date_asc">Logged: Oldest First</option>
                    <option value="name_asc">Vehicle / Visitor: A to Z</option>
                    <option value="name_desc">Vehicle / Visitor: Z to A</option>
                  </select>
                </div>
              </div>

              {/* Date Presets & Date Range Search Bar */}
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

                  {(fromDate || toDate || searchQuery || statusFilter !== "all" || actionFilter !== "all" || datePreset !== "all") && (
                    <button type="button" className="btn btn-outline btn-sm" onClick={resetAllFilters} style={{ fontSize: "0.8rem" }}>
                      Clear Filters
                    </button>
                  )}
                  
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => fetchTodayData()} style={{ fontSize: "0.8rem", display: "flex", alignItems: "center", gap: "6px" }}>
                    <SearchIcon size={14} /> Apply Date Filter
                  </button>
                </div>
              </div>
            </div>

            {filteredLogs.length === 0 ? (
              <p className="empty-state">No matching vehicle activity logs found.</p>
            ) : (
              <div className="data-table-container">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th style={{ whiteSpace: "nowrap" }}>Pass ID</th>
                      <th style={{ whiteSpace: "nowrap" }}>Action</th>
                      <th style={{ whiteSpace: "nowrap" }}>Vehicle Plate</th>
                      <th>Visitor</th>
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
                        <tr
                          key={log.id}
                          style={{ cursor: log.visitor_pass ? "pointer" : "default" }}
                          onClick={() => log.visitor_pass && setPrintPass(log.visitor_pass)}
                          title={log.visitor_pass ? "Click to view associated visitor pass badge" : undefined}
                        >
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
                          <td style={{ whiteSpace: "nowrap" }}><code>{cleanPlate}</code></td>
                          <td style={{ minWidth: "110px" }}><strong>{cleanVisitor}</strong></td>
                          <td>{cleanPurpose}</td>
                          <td style={{ minWidth: "130px" }}>{hostName === "—" ? hostUnit : `${hostName} (${hostUnit})`}</td>
                          <td style={{ whiteSpace: "nowrap" }}>{log.guard?.full_name || "—"}</td>
                          <td style={{ whiteSpace: "nowrap", fontSize: "0.84rem" }}>{formatDateTime(log.timestamp)}</td>
                          <td style={{ whiteSpace: "nowrap" }}>
                            {log.visitor_pass && (log.visitor_pass.status === "in_campus" || log.visitor_pass.status === "used") ? (
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleMarkExit(log.visitor_pass);
                                }}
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
                
                {filteredLogs.length > visibleLogsCount && (
                  <div style={{ display: "flex", justifyContent: "center", gap: "12px", marginTop: "20px" }}>
                    <button className="btn btn-outline" onClick={() => setVisibleLogsCount(v => v + 10)}>
                      Show 10 More
                    </button>
                    <button className="btn btn-outline" onClick={() => setVisibleLogsCount(filteredLogs.length)}>
                      Show All {filteredLogs.length}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Printable Pass Modal (Formatted for Printing & PDF Export) */}
      {printPass && (
        <Suspense fallback={null}>
          <PrintablePassModal
            pass={printPass}
            onClose={() => setPrintPass(null)}
            onMarkExit={handleMarkExit}
          />
        </Suspense>
      )}
    </>
  );
}
