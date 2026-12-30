import {
  callSupabaseRpc,
  getSharedServiceSettings,
  normalizePlateEndpoint,
  resolvePlateReaderEndpoints,
} from "./_shared.js";

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-VVAS-User-Id");
  if (req.method === "OPTIONS") return res.status(200).end();

  if (req.method === "GET") {
    const cfg = await getSharedServiceSettings();
    return res.status(200).json({
      ...cfg,
      effective_endpoints: resolvePlateReaderEndpoints(cfg.plate_reader_mode, cfg.plate_reader_url),
    });
  }

  if (req.method === "POST") {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
    const current = await getSharedServiceSettings();
    const backendMode = String(body.backend_mode ?? current.backend_mode ?? "auto").trim().toLowerCase();
    const backendUrl = String(body.backend_url ?? current.backend_url ?? "").trim();
    const plateMode = String(body.plate_reader_mode ?? current.plate_reader_mode ?? "auto").trim().toLowerCase();
    const rawPlateUrl = String(body.plate_reader_url ?? current.plate_reader_url ?? "").trim();
    const plateUrl = rawPlateUrl ? normalizePlateEndpoint(rawPlateUrl) : "";
    const userId = req.headers["x-vvas-user-id"] ? Number(req.headers["x-vvas-user-id"]) : null;

    const saved = await callSupabaseRpc("vvas_set_service_settings", {
      p_backend_mode: backendMode,
      p_backend_url: backendUrl,
      p_plate_reader_mode: plateMode,
      p_plate_reader_url: plateUrl,
      p_user_id: Number.isFinite(userId) ? userId : null,
    });

    return res.status(200).json({
      ok: true,
      ...(saved || {}),
      effective_endpoints: resolvePlateReaderEndpoints(plateMode, plateUrl),
    });
  }

  return res.status(405).json({ detail: "Method not allowed" });
}
