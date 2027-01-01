export const SUPABASE_URL =
  process.env.SUPABASE_URL || "https://dvwrtqhwzzwdgfanimnd.supabase.co";
export const SUPABASE_ANON_KEY =
  process.env.SUPABASE_ANON_KEY ||
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImR2d3J0cWh3enp3ZGdmYW5pbW5kIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU2MDcxOTUsImV4cCI6MjExMTE4MzE5NX0.YESpcBuvs-sus1REZCF5VQJzLaYeQo9gl8-aDQvNWag";

export const EC2_DEFAULT_URL =
  (process.env.PLATE_READER_URL || "https://anpr.fluffywoofminion.shop/api/v1/plates").trim();
export const HF_DEFAULT_URL =
  (process.env.PLATE_READER_FALLBACK_URL || "https://varun-77-vvas-plate-reader.hf.space/api/v1/plates").trim();

export async function callSupabaseRpc(name, payload = {}) {
  const res = await fetch(`${SUPABASE_URL.replace(/\/+$/, "")}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    throw new Error(`Supabase RPC ${name} failed (${res.status}): ${txt}`);
  }
  return res.json();
}

export function normalizePlateEndpoint(rawUrl) {
  let clean = String(rawUrl || "").trim().replace(/\/+$/, "");
  if (!clean) return "";
  if (!/^https?:\/\//i.test(clean)) clean = `http://${clean}`;
  if (!clean.includes("/api/")) clean = `${clean}/api/v1/plates`;
  return clean;
}

export function normalizePlateString(raw) {
  return String(raw || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

export function extractValidPlate(rawText) {
  const clean = normalizePlateString(rawText);
  if (clean.length >= 6 && clean.length <= 11) return clean;
  return "";
}

let _sharedSettingsCache = { ts: 0, promise: null, data: null };
const SHARED_SETTINGS_TTL_MS = 15000;
const DEFAULT_SETTINGS = {
  backend_mode: "auto",
  backend_url: "",
  plate_reader_mode: "auto",
  plate_reader_url: "",
};

export async function getSharedServiceSettings(force = false) {
  const now = Date.now();
  if (!force && _sharedSettingsCache.data && now - _sharedSettingsCache.ts < SHARED_SETTINGS_TTL_MS) {
    return _sharedSettingsCache.data;
  }
  if (!force && _sharedSettingsCache.promise) {
    return _sharedSettingsCache.promise;
  }
  const req = callSupabaseRpc("vvas_get_service_settings", {})
    .then((data) => {
      const normalized = {
        backend_mode: data?.backend_mode || "auto",
        backend_url: data?.backend_url || "",
        plate_reader_mode: data?.plate_reader_mode || "auto",
        plate_reader_url: data?.plate_reader_url || "",
      };
      _sharedSettingsCache = { ts: Date.now(), promise: null, data: normalized };
      return normalized;
    })
    .catch(() => {
      _sharedSettingsCache = { ts: 0, promise: null, data: null };
      return DEFAULT_SETTINGS;
    });
  _sharedSettingsCache = { ..._sharedSettingsCache, promise: req };
  return req;
}

export function resolvePlateReaderEndpoints(mode = "auto", customUrl = "") {
  const m = String(mode || "auto").trim().toLowerCase();
  const normalized = normalizePlateEndpoint(customUrl);
  if (m === "hf") return [HF_DEFAULT_URL];
  if ((m === "aws" || m === "mac" || m === "custom") && normalized) return [normalized];
  if (m === "aws") return [EC2_DEFAULT_URL];
  if (m === "mac") return [normalized || "http://127.0.0.1:7860/api/v1/plates"];
  return Array.from(new Set([EC2_DEFAULT_URL, HF_DEFAULT_URL].filter(Boolean)));
}

export async function probePlateEngine(url, timeoutMs = 2500) {
  if (!url) {
    return { configured: false, reachable: false, latency_ms: null, status_code: null };
  }
  const t0 = Date.now();
  const isHf = url.includes(".hf.space");
  const base = url.split("/api/")[0].replace(/\/+$/, "");
  const probeUrl = isHf ? `${base}/gradio_api/info` : `${base}/`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let r = await fetch(probeUrl, { method: "GET", signal: controller.signal });
    let reachable = r.status >= 200 && r.status < 400;
    if (isHf && r.status === 404) {
      r = await fetch(`${base}/`, { method: "GET", signal: controller.signal });
      reachable = r.status >= 200 && r.status < 400;
    }
    return {
      configured: true,
      reachable,
      latency_ms: Date.now() - t0,
      status_code: r.status,
    };
  } catch {
    return { configured: true, reachable: false, latency_ms: null, status_code: null };
  } finally {
    clearTimeout(timer);
  }
}

async function invokeGradioHf(endpointUrl, imageBuffer) {
  const baseUrl = endpointUrl.split("/api/")[0].replace(/\/+$/, "");
  const form = new FormData();
  form.append("files", new Blob([imageBuffer], { type: "image/jpeg" }), "vehicle.jpg");

  const upRes = await fetch(`${baseUrl}/gradio_api/upload`, {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(15000),
  });
  if (!upRes.ok) throw new Error(`HF upload HTTP ${upRes.status}`);
  const uploaded = await upRes.json();
  const filePath = Array.isArray(uploaded) ? uploaded[0] : uploaded?.path;
  if (!filePath) throw new Error("HF upload returned empty path");

  const callRes = await fetch(`${baseUrl}/gradio_api/call/predict`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ data: [{ path: filePath, meta: { _type: "gradio.FileData" } }] }),
    signal: AbortSignal.timeout(15000),
  });
  if (!callRes.ok) throw new Error(`HF predict HTTP ${callRes.status}`);
  const callData = await callRes.json();
  const eventId = callData?.event_id;
  if (!eventId) throw new Error("HF missing event_id");

  const sseRes = await fetch(`${baseUrl}/gradio_api/call/predict/${eventId}`, {
    method: "GET",
    signal: AbortSignal.timeout(40000),
  });
  if (!sseRes.ok) throw new Error(`HF result HTTP ${sseRes.status}`);

  const parseSseLine = (line) => {
    if (!line.startsWith("data:")) return null;
    const payloadStr = line.slice(5).trim();
    if (!payloadStr || payloadStr === "null") return null;
    let parsed;
    try {
      parsed = JSON.parse(payloadStr);
    } catch {
      return null;
    }
    const items = Array.isArray(parsed) ? parsed : [parsed];
    for (const item of items) {
      if (item && typeof item === "object" && Array.isArray(item.plates)) {
        if (item.plates.length === 0) return { plate: "", confidence: 0, engine_used: "hf_fallback" };
        const best = item.plates[0];
        return {
          plate: extractValidPlate(best.number || best.plate || "") || normalizePlateString(best.number || best.plate || ""),
          confidence: Number(best.confidence || 0.85),
          engine_used: "hf_fallback",
        };
      }
      if (typeof item === "string") {
        const cand = extractValidPlate(item);
        if (cand) return { plate: cand, confidence: 0.85, engine_used: "hf_fallback" };
      }
    }
    return null;
  };

  if (sseRes.body?.getReader) {
    const reader = sseRes.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() || "";
        for (const line of lines) {
          const hit = parseSseLine(line);
          if (hit) {
            await reader.cancel().catch(() => {});
            return hit;
          }
        }
      }
      if (buffer) {
        const hit = parseSseLine(buffer);
        if (hit) return hit;
      }
    } finally {
      reader.releaseLock();
    }
    return { plate: "", confidence: 0, engine_used: "hf_fallback" };
  }

  const rawText = await sseRes.text();
  for (const line of rawText.split(/\r?\n/)) {
    const hit = parseSseLine(line);
    if (hit) return hit;
  }
  return { plate: "", confidence: 0, engine_used: "hf_fallback" };
}

const MAX_BODY_BYTES = 10 * 1024 * 1024;

export function readRawBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let aborted = false;
    req.on("data", (c) => {
      if (aborted) return;
      total += c.length;
      if (total > maxBytes) {
        aborted = true;
        const err = new Error("Request payload exceeds maximum allowed size (10 MB).");
        err.statusCode = 413;
        req.destroy(err);
        reject(err);
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      if (!aborted) resolve(Buffer.concat(chunks));
    });
    req.on("error", (err) => {
      if (!aborted) reject(err);
    });
  });
}

export function parseMultipart(buffer, boundary) {
  const fields = {};
  let fileBuffer = null;
  const sep = Buffer.from(`--${boundary}`);
  let pos = buffer.indexOf(sep);
  while (pos !== -1) {
    const next = buffer.indexOf(sep, pos + sep.length);
    if (next === -1) break;
    let part = buffer.subarray(pos + sep.length, next);
    if (part.subarray(0, 2).toString() === "\r\n") part = part.subarray(2);
    if (part.subarray(part.length - 2).toString() === "\r\n") part = part.subarray(0, part.length - 2);
    const headerEnd = part.indexOf(Buffer.from("\r\n\r\n"));
    if (headerEnd !== -1) {
      const headersStr = part.subarray(0, headerEnd).toString("utf8");
      const content = part.subarray(headerEnd + 4);
      const nameMatch = headersStr.match(/name="([^"]+)"/);
      const isFile = /filename="/.test(headersStr);
      if (nameMatch) {
        if (isFile) {
          fileBuffer = content;
        } else {
          fields[nameMatch[1]] = content.toString("utf8");
        }
      }
    }
    pos = next;
  }
  return { fields, fileBuffer };
}

export async function parseIncomingPayload(req) {
  const contentType = String(req.headers["content-type"] || "");
  if (req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body)) {
    return { fields: req.body, imageBuffer: null };
  }
  const rawBody = await readRawBody(req);
  let fields = {};
  let imageBuffer = null;

  if (contentType.includes("multipart/form-data")) {
    const bMatch = contentType.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
    const boundary = bMatch?.[1] || bMatch?.[2];
    if (boundary) {
      const parsed = parseMultipart(rawBody, boundary);
      fields = parsed.fields;
      imageBuffer = parsed.fileBuffer;
    }
  } else if (contentType.includes("application/json")) {
    try {
      fields = JSON.parse(rawBody.toString("utf8") || "{}");
    } catch {
      fields = {};
    }
  } else if (contentType.includes("application/x-www-form-urlencoded")) {
    const params = new URLSearchParams(rawBody.toString("utf8"));
    for (const [k, v] of params.entries()) fields[k] = v;
  }

  if (!imageBuffer && fields.image_base64) {
    const b64 = String(fields.image_base64).includes(",")
      ? String(fields.image_base64).split(",")[1]
      : String(fields.image_base64);
    imageBuffer = Buffer.from(b64, "base64");
  }
  return { fields, imageBuffer };
}

export async function invokePlateReader(endpointUrl, imageBuffer) {
  if (endpointUrl.includes(".hf.space")) {
    return invokeGradioHf(endpointUrl, imageBuffer);
  }
  const form = new FormData();
  form.append("image", new Blob([imageBuffer], { type: "image/jpeg" }), "vehicle.jpg");
  const target = `${endpointUrl}${endpointUrl.includes("?") ? "&" : "?"}numbers_only=1`;
  const res = await fetch(target, {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Plate Reader HTTP ${res.status}`);
  const data = await res.json();
  const plates = Array.isArray(data?.plates) ? data.plates : [];
  const confMap = data?.confidence || {};
  if (plates.length === 0) {
    return { plate: "", confidence: 0, engine_used: "ec2" };
  }
  const bestRaw = plates[0];
  const plate = extractValidPlate(bestRaw) || normalizePlateString(bestRaw);
  const confRaw = Number(confMap[bestRaw] ?? 0.9);
  const conf = confRaw > 1 ? confRaw / 100 : confRaw;
  const isMac = /127\.0\.0\.1|localhost|192\.168\.|10\.|172\./.test(endpointUrl);
  return {
    plate,
    confidence: Math.round(conf * 100) / 100,
    engine_used: isMac ? "mac_local" : "ec2",
  };
}
