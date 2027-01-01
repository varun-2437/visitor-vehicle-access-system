import axios from "axios";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./supabaseConfig";
import { getBackendServiceConfig, getPlateReaderServiceConfig } from "./utils/serviceConfig";
import { getStoredToken, getStoredUser } from "./utils/authStorage";

const FALLBACK_VERCEL_URL = "https://visitor-vehicle-access-system.vercel.app";

export function resolveApiBaseUrl() {
  const customBackend = getBackendServiceConfig();
  if (customBackend.mode !== "auto" && customBackend.url) {
    return customBackend.url.replace(/\/+$/, "");
  }
  const envBase = (import.meta.env.VITE_API_BASE_URL || "").trim().replace(/\/+$/, "");
  if (envBase) return envBase;
  const hostname = (typeof window !== "undefined" && window.location.hostname) || "localhost";
  const isLocal =
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(hostname);
  if (isLocal) return `http://${hostname}:8000`;
  if (typeof window !== "undefined" && window.location.origin) {
    return window.location.origin.replace(/\/+$/, "");
  }
  return FALLBACK_VERCEL_URL;
}

export function resolveAssetUrl(assetPath) {
  if (!assetPath) return "";
  if (assetPath.startsWith("data:") || assetPath.startsWith("http")) return assetPath;
  const suffix = assetPath.startsWith("/") ? assetPath : `/${assetPath}`;
  return `${resolveApiBaseUrl()}${suffix}`;
}

const getBaseURL = () => resolveApiBaseUrl();

const rawSupabase = axios.create({
  baseURL: `${SUPABASE_URL}/rest/v1/rpc`,
  headers: {
    apikey: SUPABASE_ANON_KEY,
    Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
    "Content-Type": "application/json",
  },
});

const TOKEN_USER_ID_RE = /(?:supabase-user-|supabase-direct-)(\d+)/;

const getTokenUserId = () => {
  const token = getStoredToken() || "";
  const m = token.match(TOKEN_USER_ID_RE);
  if (m) return parseInt(m[1], 10);
  return getStoredUser()?.id || null;
};

async function callRpc(name, payload = {}) {
  try {
    const res = await rawSupabase.post(`/${name}`, payload);
    return { status: 200, data: res.data };
  } catch (err) {
    const msg =
      err.response?.data?.message ||
      err.response?.data?.hint ||
      err.message ||
      "Supabase RPC error";
    const status = err.response?.status || 500;
    const error = new Error(msg);
    error.response = {
      status,
      data: { detail: msg },
    };
    throw error;
  }
}

async function makeQrDataUrl(token) {
  if (!token) return null;
  try {
    const { default: QRCode } = await import("qrcode");
    return await QRCode.toDataURL(token, { width: 320, margin: 2 });
  } catch {
    return null;
  }
}

let statsCache = { key: "", ts: 0, promise: null, data: null };
const STATS_TTL_MS = 5000;

async function routeToSupabase(config) {
  const url = config.url || "";
  const method = (config.method || "get").toLowerCase();
  const params = config.params || {};
  let body = {};
  if (config.data) {
    body = typeof config.data === "string" ? JSON.parse(config.data) : config.data;
  }

  const user = getStoredUser();
  const userId = getTokenUserId() || 1;
  const userRole = user?.role || "resident";

  // ── CSRF (not needed for direct Supabase REST) ──
  if (url === "/api/csrf-token") {
    return { status: 200, data: { csrf_token: "supabase-direct" } };
  }

  // ── Auth ──
  if (url === "/api/auth/login" && method === "post") {
    return await callRpc("vvas_login", {
      p_username: body.username || "",
      p_password: body.password || "",
    });
  }
  if (url === "/api/auth/me" && method === "get") {
    return await callRpc("vvas_me", { p_user_id: userId });
  }
  if (url === "/api/auth/change-password" && method === "put") {
    return await callRpc("vvas_change_password", {
      p_user_id: userId,
      p_current_password: body.current_password || "",
      p_new_password: body.new_password || "",
    });
  }
  if ((url === "/api/auth/signup" || url === "/api/auth/register") && method === "post") {
    return await callRpc("vvas_signup", {
      p_username: body.username,
      p_email: body.email,
      p_password: body.password,
      p_full_name: body.full_name,
      p_role: body.role || "resident",
      p_flat_number: body.flat_number || null,
      p_auto_approve: url === "/api/auth/register" || (body.role || "resident") !== "guard",
    });
  }

  // ── Passes & QR ──
  if (url === "/api/qr/my-passes" || url === "/api/qr/today-passes") {
    const allTime =
      url === "/api/qr/my-passes" ||
      params.all_time === true ||
      params.all_time === "true" ||
      (!params.from_date && !params.to_date);
    return await callRpc("vvas_api_get_passes", {
      p_user_id: userId,
      p_role: url === "/api/qr/my-passes" ? "resident" : userRole,
      p_from_date: params.from_date || null,
      p_to_date: params.to_date || null,
      p_all_time: Boolean(allTime),
    });
  }

  if (url === "/api/qr/generate" && method === "post") {
    const created = await callRpc("vvas_api_create_pass", {
      p_visitor_name: body.visitor_name,
      p_vehicle_number: body.vehicle_number || "",
      p_purpose: body.purpose || "",
      p_resident_id: userId,
      p_hours_valid: parseInt(body.hours_valid || 24, 10),
    });
    if (created.data?.id && created.data?.qr_token) {
      const qrDataUrl = await makeQrDataUrl(created.data.qr_token);
      if (qrDataUrl) {
        await callRpc("vvas_update_pass_qr", {
          p_pass_id: created.data.id,
          p_qr_image_path: qrDataUrl,
        });
        created.data.qr_image_path = qrDataUrl;
      }
    }
    return created;
  }

  if (url === "/api/qr/verify" && method === "post") {
    return await callRpc("vvas_verify_qr", {
      p_qr_token: body.qr_token || "",
      p_action: body.action || null,
      p_scanned_by: userId,
    });
  }

  const markExitMatch = url.match(/^\/api\/qr\/passes\/(\d+)\/mark-exit$/);
  if (markExitMatch && method === "post") {
    return await callRpc("vvas_mark_exit", {
      p_pass_id: parseInt(markExitMatch[1], 10),
      p_scanned_by: userId,
    });
  }

  if (url === "/api/qr/manual-entry" && method === "post") {
    const res = await callRpc("vvas_api_manual_entry", {
      p_visitor_name: body.visitor_name,
      p_vehicle_number: body.vehicle_number || "",
      p_purpose: body.purpose || "Manual Gate Entry",
      p_action: body.action || "entry",
      p_scanned_by: userId,
    });
    const vp = res.data?.visitor_pass;
    if (vp?.id && vp?.qr_token) {
      const qrDataUrl = await makeQrDataUrl(vp.qr_token);
      if (qrDataUrl) {
        await callRpc("vvas_update_pass_qr", {
          p_pass_id: vp.id,
          p_qr_image_path: qrDataUrl,
        });
        vp.qr_image_path = qrDataUrl;
      }
    }
    return res;
  }

  if (url === "/api/qr/stats" && method === "get") {
    const now = new Date();
    const startMs = params.from_date
      ? new Date(params.from_date).getTime()
      : new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0).getTime();
    const endMs = params.to_date
      ? new Date(params.to_date).getTime()
      : new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999).getTime();

    const cacheKey = `${startMs}-${endMs}`;
    const nowTs = Date.now();
    if (statsCache.key === cacheKey && statsCache.data && nowTs - statsCache.ts < STATS_TTL_MS) {
      return { status: 200, data: statsCache.data };
    }
    if (statsCache.key === cacheKey && statsCache.promise) {
      const data = await statsCache.promise;
      return { status: 200, data };
    }

    const fetchPromise = Promise.all([
      callRpc("vvas_api_get_passes", {
        p_user_id: 1,
        p_role: "admin",
        p_from_date: null,
        p_to_date: null,
        p_all_time: true,
      }),
      callRpc("vvas_api_get_logs", {
        p_from_date: null,
        p_to_date: null,
        p_all_time: true,
      }),
      callRpc("vvas_list_permanent_vehicles", { p_role: null }).catch(() => ({ data: [] })),
      callRpc("vvas_list_rfid_tags").catch(() => ({ data: [] })),
    ]).then(([passesRes, logsRes, permRes, rfidRes]) => {
      const passes = Array.isArray(passesRes.data) ? passesRes.data : [];
      const logs = Array.isArray(logsRes.data) ? logsRes.data : [];
      const permVehicles = Array.isArray(permRes.data) ? permRes.data : [];
      const rfidTags = Array.isArray(rfidRes.data) ? rfidRes.data : [];

      const linkedRfids = new Set();
      let permInside = 0;
      for (let i = 0; i < permVehicles.length; i++) {
        const pv = permVehicles[i];
        const uid = (pv.rfid_tag_uid || "").trim().toUpperCase();
        if (uid) linkedRfids.add(uid);
        if (pv.last_status === "inside") permInside++;
      }

      let passInside = 0;
      let not_inside_passes = 0;
      let total_passes = 0;
      for (let i = 0; i < passes.length; i++) {
        const p = passes[i];
        const st = p.status;
        if (st === "in_campus" || st === "used") passInside++;
        else if (st === "not_inside" || st === "approved") not_inside_passes++;
        const t = new Date(p.created_at || p.valid_from || 0).getTime();
        if (t >= startMs && t <= endMs) total_passes++;
      }

      let standaloneRfidInside = 0;
      for (let i = 0; i < rfidTags.length; i++) {
        const tag = rfidTags[i];
        if (tag.last_status === "inside" && !linkedRfids.has((tag.tag_uid || "").trim().toUpperCase())) {
          standaloneRfidInside++;
        }
      }

      let total_visited = 0;
      for (let i = 0; i < logs.length; i++) {
        const t = new Date(logs[i].timestamp || 0).getTime();
        if (t >= startMs && t <= endMs) total_visited++;
      }

      const data = {
        vehicles_inside: passInside + permInside + standaloneRfidInside,
        not_inside_passes,
        total_visited,
        total_passes,
      };
      statsCache = { key: cacheKey, ts: Date.now(), promise: null, data };
      return data;
    }).catch((err) => {
      statsCache = { key: "", ts: 0, promise: null, data: null };
      throw err;
    });

    statsCache = { key: cacheKey, ts: nowTs, promise: fetchPromise, data: null };
    const data = await fetchPromise;
    return { status: 200, data };
  }

  // ── Logs ──
  if (url === "/api/admin/logs" || url === "/api/qr/today-logs") {
    const allTime =
      url === "/api/admin/logs" ||
      params.all_time === true ||
      params.all_time === "true" ||
      (!params.from_date && !params.to_date);
    return await callRpc("vvas_api_get_logs", {
      p_from_date: params.from_date || null,
      p_to_date: params.to_date || null,
      p_all_time: Boolean(allTime),
    });
  }

  // ── Admin Users & API Keys ──
  if (url === "/api/admin/users" && method === "get") {
    return await callRpc("vvas_admin_users");
  }
  const approveMatch = url.match(/^\/api\/admin\/users\/(\d+)\/approve$/);
  if (approveMatch && method === "put") {
    return await callRpc("vvas_approve_user", { p_user_id: parseInt(approveMatch[1], 10) });
  }
  const rejectMatch = url.match(/^\/api\/admin\/users\/(\d+)\/reject$/);
  if (rejectMatch && method === "put") {
    return await callRpc("vvas_reject_user", {
      p_user_id: parseInt(rejectMatch[1], 10),
      p_reason: body.rejection_reason || "Rejected by Admin",
    });
  }
  const deleteUserMatch = url.match(/^\/api\/admin\/users\/(\d+)$/);
  if (deleteUserMatch && method === "delete") {
    return await callRpc("vvas_delete_user", { p_user_id: parseInt(deleteUserMatch[1], 10) });
  }

  if (url === "/api/admin/api-keys" && method === "get") {
    return await callRpc("vvas_admin_api_keys");
  }
  if (url === "/api/admin/api-keys" && method === "post") {
    return await callRpc("vvas_create_api_key", {
      p_description: body.description || "Hardware Key",
      p_created_by: userId,
    });
  }
  const deleteKeyMatch = url.match(/^\/api\/admin\/api-keys\/(\d+)$/);
  if (deleteKeyMatch && method === "delete") {
    return await callRpc("vvas_delete_api_key", { p_key_id: parseInt(deleteKeyMatch[1], 10) });
  }

  // ── RFID Tag Registry & Verification ──
  if (url === "/api/rfid/tags" && method === "get") {
    return await callRpc("vvas_list_rfid_tags");
  }
  if (url === "/api/rfid/tags" && method === "post") {
    return await callRpc("vvas_register_rfid_tag", {
      p_tag_uid: body.tag_uid || "",
      p_owner_name: body.owner_name || "",
      p_vehicle_number: body.vehicle_number || "",
      p_role_label: body.role_label || "Resident",
      p_flat_or_dept: body.flat_or_dept || null,
    });
  }
  const revokeRfidMatch = url.match(/^\/api\/rfid\/tags\/(\d+)\/revoke$/);
  if (revokeRfidMatch && method === "post") {
    return await callRpc("vvas_revoke_rfid_tag", {
      p_tag_id: parseInt(revokeRfidMatch[1], 10),
      p_revoke: body.revoke !== false,
      p_reason: body.reason || "Revoked by Admin",
    });
  }
  const deleteRfidMatch = url.match(/^\/api\/rfid\/tags\/(\d+)$/);
  if (deleteRfidMatch && method === "delete") {
    return await callRpc("vvas_delete_rfid_tag", { p_tag_id: parseInt(deleteRfidMatch[1], 10) });
  }
  if (url === "/api/rfid/verify" && method === "post") {
    return await callRpc("vvas_verify_rfid", {
      p_tag_uid: body.tag_uid || "",
      p_action: body.action || null,
    });
  }
  if (url === "/api/rfid/jobs" && method === "post") {
    return await callRpc("vvas_create_rfid_job", {
      p_command: body.command || "read",
      p_payload_text: body.payload_text || null,
      p_block_addr: body.block_addr || 4,
    });
  }
  const getRfidJobMatch = url.match(/^\/api\/rfid\/jobs\/(\d+)$/);
  if (getRfidJobMatch && method === "get") {
    return await callRpc("vvas_get_rfid_job", { p_job_id: parseInt(getRfidJobMatch[1], 10) });
  }

  // ── Permanent Vehicles (Parent & Faculty — 1 vehicle per user, 6m–4y validity) ──
  if (url === "/api/permanent-vehicles/mine" && method === "get") {
    return await callRpc("vvas_get_my_permanent_vehicle", {
      p_user_id: params.user_id ? parseInt(params.user_id, 10) : userId,
    });
  }
  if (url === "/api/permanent-vehicles/lookup" && method === "get") {
    return await callRpc("vvas_lookup_permanent_plate", {
      p_vehicle_number: params.vehicle_number || "",
    });
  }
  if (url === "/api/permanent-vehicles" && method === "get") {
    return await callRpc("vvas_list_permanent_vehicles", {
      p_role: params.role || null,
    });
  }
  if (url === "/api/permanent-vehicles" && method === "post") {
    return await callRpc("vvas_upsert_permanent_vehicle", {
      p_user_id: body.user_id ? parseInt(body.user_id, 10) : userId,
      p_owner_role: body.owner_role || (userRole === "faculty" ? "faculty" : "parent"),
      p_vehicle_number: body.vehicle_number || "",
      p_validity_months: parseInt(body.validity_months || 12, 10),
      p_student_or_dept: body.student_or_dept || null,
      p_rfid_tag_uid: body.rfid_tag_uid || null,
      p_driver_license_number: body.driver_license_number || null,
      p_rc_book_number: body.rc_book_number || null,
      p_plate_image_url: body.plate_image_url || null,
    });
  }
  const verifyPermMatch = url.match(/^\/api\/permanent-vehicles\/(\d+)\/verify$/);
  if (verifyPermMatch && method === "post") {
    return await callRpc("vvas_verify_permanent_vehicle", {
      p_id: parseInt(verifyPermMatch[1], 10),
      p_status: body.status || "verified",
      p_verified_by: userId || null,
      p_reason: body.reason || null,
    });
  }
  const logPermMatch = url.match(/^\/api\/permanent-vehicles\/(\d+)\/log-access$/);
  if (logPermMatch && method === "post") {
    return await callRpc("vvas_log_permanent_vehicle_access", {
      p_id: parseInt(logPermMatch[1], 10),
      p_action: body.action || null,
      p_scanned_by: userId || null,
      p_access_method: body.access_method || "anpr",
    });
  }
  const deletePermMatch = url.match(/^\/api\/permanent-vehicles\/(\d+)$/);
  if (deletePermMatch && method === "delete") {
    return await callRpc("vvas_delete_permanent_vehicle", {
      p_id: parseInt(deletePermMatch[1], 10),
    });
  }

  // ── ANPR Saved Scan Samples (Admin Gallery) ──
  if (url === "/api/admin/anpr-samples" && method === "get") {
    return await callRpc("vvas_list_anpr_samples", {
      p_limit: parseInt(params.limit || 100, 10),
    });
  }
  const deleteAnprSampleMatch = url.match(/^\/api\/admin\/anpr-samples\/(\d+)$/);
  if (deleteAnprSampleMatch && method === "delete") {
    return await callRpc("vvas_delete_anpr_sample", {
      p_id: parseInt(deleteAnprSampleMatch[1], 10),
    });
  }

  // ── ANPR Entry/Exit Logging -> Route directly to Supabase so stats & logs stay 100% synced ──
  if (url === "/api/anpr/log-entry-exit" && method === "post") {
    const action = (body.action || "entry").toLowerCase();
    const plate = (body.vehicle_number || "").trim().toUpperCase();
    if (body.pass_id) {
      const passesRes = await callRpc("vvas_api_get_passes", {
        p_user_id: userId || 1,
        p_role: userRole || "guard",
        p_from_date: null,
        p_to_date: null,
        p_all_time: true,
      });
      const matched = (passesRes.data || []).find((p) => p.id === body.pass_id);
      if (matched?.qr_token) {
        if (action === "entry" && matched.status === "in_campus") {
          throw { response: { status: 400, data: { detail: `Vehicle ${plate} is already inside campus. Switch to Vehicle Exit to log exit.` } } };
        }
        if (action === "exit" && matched.status !== "in_campus" && matched.status !== "used") {
          throw { response: { status: 400, data: { detail: `Cannot log EXIT: Vehicle ${plate} is not currently inside campus.` } } };
        }
        return await callRpc("vvas_verify_qr", {
          p_qr_token: matched.qr_token,
          p_action: action,
          p_scanned_by: userId || 5,
        });
      }
    }
    if (action === "exit") {
      throw { response: { status: 400, data: { detail: `Cannot log EXIT: Vehicle ${plate} has no active ENTRY inside campus.` } } };
    }
    return await callRpc("vvas_api_manual_entry", {
      p_visitor_name: body.visitor_name || `Visitor (${plate})`,
      p_vehicle_number: plate,
      p_purpose: body.purpose || "Guest Visit",
      p_action: "entry",
      p_scanned_by: userId || 5,
    });
  }

  // ── GateCam -> Guard Web Approval QR Queue ──
  if (url === "/api/gate-qr/submit" && method === "post") {
    return await callRpc("vvas_submit_gate_qr_scan", {
      p_qr_token: body.qr_token || "",
      p_device_info: body.device_info || "GateCam",
    });
  }
  if (url === "/api/gate-qr/pending" && method === "get") {
    return await callRpc("vvas_get_pending_gate_qr_scans");
  }
  const resolveGateQrMatch = url.match(/^\/api\/gate-qr\/(\d+)\/resolve$/);
  if (resolveGateQrMatch && method === "post") {
    return await callRpc("vvas_resolve_gate_qr_scan", {
      p_scan_id: parseInt(resolveGateQrMatch[1], 10),
      p_approve: body.approve !== false,
      p_guard_id: userId || 5,
      p_action: body.action || null,
    });
  }

  return null; // Fall through to Python backend for /api/anpr/*
}

const defaultAdapter = axios.getAdapter(axios.defaults.adapter);

const API = axios.create({
  baseURL: getBaseURL(),
  withCredentials: true,
  xsrfCookieName: "XSRF-TOKEN",
  xsrfHeaderName: "X-XSRF-TOKEN",
  adapter: async (config) => {
    const supaResult = await routeToSupabase(config);
    if (supaResult !== null) {
      return {
        data: supaResult.data,
        status: supaResult.status,
        statusText: "OK",
        headers: { "content-type": "application/json" },
        config,
      };
    }
    // Dynamically apply user-selected Backend API base URL & Plate Reader routing headers
    config.baseURL = resolveApiBaseUrl();
    const plateCfg = getPlateReaderServiceConfig();
    config.headers = config.headers || {};
    if (plateCfg.mode && plateCfg.mode !== "auto") {
      config.headers["X-Plate-Reader-Mode"] = plateCfg.mode;
      if (plateCfg.url) {
        config.headers["X-Plate-Reader-Url"] = plateCfg.url;
      }
    }
    // Carry over Supabase-mode user identity to local FastAPI (/api/anpr/*)
    const user = getStoredUser();
    const token = getStoredToken() || localStorage.getItem("vvas_token") || "vvas-supabase-session";
    config.headers["Authorization"] = `Bearer ${token}`;
    if (user?.id) {
      config.headers["X-VVAS-User-Id"] = String(user.id);
    }
    return defaultAdapter(config);
  },
});

export default API;
