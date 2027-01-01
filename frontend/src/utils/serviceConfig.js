import { SUPABASE_URL, SUPABASE_ANON_KEY } from "../supabaseConfig";

const VERCEL_SERVERLESS_URL =
  typeof window !== "undefined" ? window.location.origin : "https://visitor-vehicle-access-system.vercel.app";
const HF_PLATE_READER_URL = "https://varun-77-vvas-plate-reader.hf.space/api/v1/plates";
const EC2_DEFAULT_BACKEND_HOST = "api.fluffywoofminion.shop";
const EC2_DEFAULT_PLATE_READER_HOST = "anpr.fluffywoofminion.shop";

const STORAGE_KEYS = {
  backendMode: "vvas_backend_mode",
  backendHost: "vvas_backend_host",
  backendUrl: "vvas_backend_url",
  plateMode: "vvas_plate_reader_mode",
  plateHost: "vvas_plate_reader_host",
  plateUrl: "vvas_plate_reader_url",
};

const IPV4_WITH_PORT_RE = /^(\d{1,3}(?:\.\d{1,3}){3})(?::(\d{1,5}))?$/;
const DOMAIN_OR_HOST_RE = /^[a-zA-Z0-9.-]+(?::(\d{1,5}))?$/;

function isValidIpv4(ip) {
  const parts = ip.split(".");
  if (parts.length !== 4) return false;
  return parts.every((p) => {
    if (!/^\d+$/.test(p)) return false;
    const n = Number(p);
    return n >= 0 && n <= 255;
  });
}

function isValidPort(portStr) {
  if (!portStr) return true;
  const n = Number(portStr);
  return Number.isInteger(n) && n >= 1 && n <= 65535;
}

export function formatAndValidateServiceHost(kind, mode, rawInput) {
  const trimmed = (rawInput || "").trim();

  if (kind === "backend") {
    if (mode === "auto") {
      return { valid: true, formattedUrl: "", error: "" };
    }
    if (mode === "vercel") {
      return { valid: true, formattedUrl: VERCEL_SERVERLESS_URL, error: "" };
    }
    const effectiveBackendRaw = trimmed || (mode === "aws" ? EC2_DEFAULT_BACKEND_HOST : "");
    if (!effectiveBackendRaw) {
      return {
        valid: false,
        formattedUrl: "",
        error: mode === "mac"
          ? "Enter your Mac LAN IP (e.g. 192.168.1.15)"
          : mode === "aws"
          ? "Enter your AWS EC2 IP or domain (e.g. api.fluffywoofminion.shop)"
          : "Enter a full backend URL (e.g. https://api.example.com)",
      };
    }

    if (mode === "custom") {
      const candidate = /^https?:\/\//i.test(effectiveBackendRaw) ? effectiveBackendRaw : `https://${effectiveBackendRaw}`;
      try {
        const parsed = new URL(candidate);
        if (!parsed.hostname) throw new Error("Missing host");
        return { valid: true, formattedUrl: parsed.toString().replace(/\/+$/, ""), error: "" };
      } catch {
        return { valid: false, formattedUrl: "", error: "Enter a valid URL like https://api.example.com or http://192.168.1.15:8000" };
      }
    }

    const stripped = effectiveBackendRaw.replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
    const ipMatch = stripped.match(IPV4_WITH_PORT_RE);
    if (ipMatch) {
      if (!isValidIpv4(ipMatch[1]) || !isValidPort(ipMatch[2])) {
        return { valid: false, formattedUrl: "", error: "Invalid IPv4 address or port (example: 192.168.1.15 or 192.168.1.15:8000)" };
      }
      const port = ipMatch[2] || "8000";
      return { valid: true, formattedUrl: `http://${ipMatch[1]}:${port}`, error: "" };
    }

    if (stripped.startsWith("localhost")) {
      const portMatch = stripped.match(/^localhost(?::(\d{1,5}))?$/i);
      if (!portMatch || !isValidPort(portMatch[1])) {
        return { valid: false, formattedUrl: "", error: "Invalid localhost port (example: localhost:8000)" };
      }
      return { valid: true, formattedUrl: `http://localhost:${portMatch[1] || "8000"}`, error: "" };
    }

    if (/^https?:\/\//i.test(effectiveBackendRaw) || DOMAIN_OR_HOST_RE.test(stripped)) {
      const candidate = /^https?:\/\//i.test(effectiveBackendRaw) ? effectiveBackendRaw : `https://${stripped}`;
      try {
        const parsed = new URL(candidate);
        if (!parsed.hostname || !parsed.hostname.includes(".")) {
          return { valid: false, formattedUrl: "", error: "Enter a valid IPv4 address (e.g. 192.168.1.15) or domain name" };
        }
        return { valid: true, formattedUrl: parsed.toString().replace(/\/+$/, ""), error: "" };
      } catch {
        return { valid: false, formattedUrl: "", error: "Invalid host or URL format" };
      }
    }

    return { valid: false, formattedUrl: "", error: "Invalid format. Use IPv4 (e.g. 192.168.1.15) or domain." };
  }

  // Plate Reader (ANPR) formatting & validation
  if (mode === "auto") {
    return { valid: true, formattedUrl: "", error: "" };
  }
  if (mode === "hf") {
    return { valid: true, formattedUrl: HF_PLATE_READER_URL, error: "" };
  }

  const effectiveRaw = trimmed || (mode === "aws" ? EC2_DEFAULT_PLATE_READER_HOST : "");
  if (!effectiveRaw) {
    return {
      valid: false,
      formattedUrl: "",
      error: mode === "mac"
        ? "Enter your Mac LAN IP (e.g. 192.168.1.15)"
        : "Enter your Plate Reader URL or IP",
    };
  }

  const appendPlatesPath = (baseUrl) => {
    const clean = baseUrl.replace(/\/+$/, "");
    return clean.includes("/api/") ? clean : `${clean}/api/v1/plates`;
  };

  if (mode === "custom") {
    const candidate = /^https?:\/\//i.test(effectiveRaw) ? effectiveRaw : `http://${effectiveRaw}`;
    try {
      const parsed = new URL(candidate);
      if (!parsed.hostname) throw new Error("Missing host");
      return { valid: true, formattedUrl: appendPlatesPath(parsed.toString()), error: "" };
    } catch {
      return { valid: false, formattedUrl: "", error: "Enter a valid URL (e.g. http://192.168.1.15:7860/api/v1/plates)" };
    }
  }

  const stripped = effectiveRaw.replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
  const ipMatch = stripped.match(IPV4_WITH_PORT_RE);
  if (ipMatch) {
    if (!isValidIpv4(ipMatch[1]) || !isValidPort(ipMatch[2])) {
      return {
        valid: false,
        formattedUrl: "",
        error: mode === "mac"
          ? "Invalid IPv4/port (example: 192.168.1.15 or 192.168.1.15:7860)"
          : "Invalid IPv4/port (example: 54.66.207.118)",
      };
    }
    const defaultPort = mode === "mac" ? ":7860" : (ipMatch[2] ? `:${ipMatch[2]}` : "");
    const chosenPort = ipMatch[2] ? `:${ipMatch[2]}` : defaultPort;
    return { valid: true, formattedUrl: `http://${ipMatch[1]}${chosenPort}/api/v1/plates`, error: "" };
  }

  if (stripped.startsWith("localhost")) {
    const portMatch = stripped.match(/^localhost(?::(\d{1,5}))?$/i);
    if (!portMatch || !isValidPort(portMatch[1])) {
      return { valid: false, formattedUrl: "", error: "Invalid localhost port (example: localhost:7860)" };
    }
    return { valid: true, formattedUrl: `http://localhost:${portMatch[1] || "7860"}/api/v1/plates`, error: "" };
  }

  if (/^https?:\/\//i.test(effectiveRaw) || DOMAIN_OR_HOST_RE.test(stripped)) {
    const candidate = /^https?:\/\//i.test(effectiveRaw) ? effectiveRaw : `https://${stripped}`;
    try {
      const parsed = new URL(candidate);
      if (!parsed.hostname || !parsed.hostname.includes(".")) {
        return { valid: false, formattedUrl: "", error: "Enter a valid IPv4 (e.g. 192.168.1.15) or domain" };
      }
      return { valid: true, formattedUrl: appendPlatesPath(parsed.toString()), error: "" };
    } catch {
      return { valid: false, formattedUrl: "", error: "Invalid host or URL format" };
    }
  }

  return { valid: false, formattedUrl: "", error: "Invalid format. Use IPv4 (e.g. 192.168.1.15) or domain." };
}

export function getBackendServiceConfig() {
  if (typeof window === "undefined") {
    return { mode: "auto", host: "", url: "" };
  }
  const mode = localStorage.getItem(STORAGE_KEYS.backendMode) || "auto";
  const host = localStorage.getItem(STORAGE_KEYS.backendHost) || "";
  const url = localStorage.getItem(STORAGE_KEYS.backendUrl) || "";
  if (mode === "railway" || url.includes("up.railway.app") || host.includes("up.railway.app")) {
    localStorage.setItem(STORAGE_KEYS.backendMode, "auto");
    localStorage.setItem(STORAGE_KEYS.backendHost, "");
    localStorage.setItem(STORAGE_KEYS.backendUrl, "");
    return { mode: "auto", host: "", url: "" };
  }
  return { mode, host, url };
}

export function formatAnprErrorMessage(err, serverMsg = "") {
  const detail = String(err?.response?.data?.detail || err?.message || serverMsg || "").trim();
  const status = err?.response?.status;
  const lower = detail.toLowerCase();
  const isInactive =
    !detail ||
    status === 404 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    lower.includes("network error") ||
    lower.includes("timeout") ||
    lower.includes("unreachable") ||
    lower.includes("sleeping") ||
    lower.includes("paused") ||
    lower.includes("ec2") ||
    lower.includes("hf space") ||
    lower.includes("anpr model error");
  if (isInactive) {
    return "ANPR is not active right now. Start/wake the ANPR model in System Health or enter the plate manually.";
  }
  return detail;
}

export function saveBackendServiceConfig(mode, host, url) {
  localStorage.setItem(STORAGE_KEYS.backendMode, mode || "auto");
  localStorage.setItem(STORAGE_KEYS.backendHost, host || "");
  localStorage.setItem(STORAGE_KEYS.backendUrl, url || "");
  window.dispatchEvent(new CustomEvent("vvas:service-config-updated"));
}

export function getPlateReaderServiceConfig() {
  if (typeof window === "undefined") {
    return { mode: "auto", host: "", url: "" };
  }
  return {
    mode: localStorage.getItem(STORAGE_KEYS.plateMode) || "auto",
    host: localStorage.getItem(STORAGE_KEYS.plateHost) || "",
    url: localStorage.getItem(STORAGE_KEYS.plateUrl) || "",
  };
}

export function savePlateReaderServiceConfig(mode, host, url) {
  localStorage.setItem(STORAGE_KEYS.plateMode, mode || "auto");
  localStorage.setItem(STORAGE_KEYS.plateHost, host || "");
  localStorage.setItem(STORAGE_KEYS.plateUrl, url || "");
  window.dispatchEvent(new CustomEvent("vvas:service-config-updated"));
}

let sharedSettingsCache = { ts: 0, promise: null, data: null };
const SHARED_SETTINGS_TTL_MS = 15000;

export async function fetchSharedServiceSettings(force = false) {
  const now = Date.now();
  if (!force && sharedSettingsCache.data && now - sharedSettingsCache.ts < SHARED_SETTINGS_TTL_MS) {
    return sharedSettingsCache.data;
  }
  if (!force && sharedSettingsCache.promise) {
    return sharedSettingsCache.promise;
  }
  const req = fetch(`${SUPABASE_URL}/rest/v1/rpc/vvas_get_service_settings`, {
    method: "POST",
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      "Content-Type": "application/json",
    },
    body: "{}",
  })
    .then(async (res) => {
      if (!res.ok) return null;
      const data = await res.json();
      sharedSettingsCache = { ts: Date.now(), promise: null, data };
      return data;
    })
    .catch(() => {
      sharedSettingsCache = { ts: 0, promise: null, data: null };
      return null;
    });
  sharedSettingsCache = { ...sharedSettingsCache, promise: req };
  return req;
}

export async function saveSharedServiceSettings({
  backend_mode = "auto",
  backend_url = "",
  plate_reader_mode = "auto",
  plate_reader_url = "",
  user_id = null,
}) {
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/vvas_set_service_settings`, {
      method: "POST",
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        p_backend_mode: backend_mode || "auto",
        p_backend_url: backend_url || "",
        p_plate_reader_mode: plate_reader_mode || "auto",
        p_plate_reader_url: plate_reader_url || "",
        p_user_id: user_id,
      }),
    });
    if (!res.ok) return null;
    const saved = await res.json();
    sharedSettingsCache = { ts: Date.now(), promise: null, data: saved };
    return saved;
  } catch {
    return null;
  }
}
