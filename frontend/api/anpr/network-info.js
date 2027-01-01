import {
  getSharedServiceSettings,
  resolvePlateReaderEndpoints,
  probePlateEngine,
} from "./_shared.js";

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Plate-Reader-Mode, X-Plate-Reader-Url, X-VVAS-User-Id");
  if (req.method === "OPTIONS") return res.status(200).end();

  const wake = String(req.query?.wake || "").toLowerCase() === "true";
  const timeoutMs = wake ? 6000 : 2500;

  const hdrMode = String(req.headers["x-plate-reader-mode"] || "").trim().toLowerCase();
  const hdrUrl = String(req.headers["x-plate-reader-url"] || "").trim();
  const hasExplicitOverride = Boolean(hdrMode && (hdrMode === "hf" || hdrUrl));
  const shared = hasExplicitOverride ? {} : await getSharedServiceSettings();

  const activeMode = hdrMode || shared.plate_reader_mode || "auto";
  const activeCustomUrl = hdrUrl || shared.plate_reader_url || "";

  if (!wake && !hdrMode && !hdrUrl) {
    res.setHeader("Cache-Control", "public, s-maxage=15, stale-while-revalidate=30");
  }
  const endpoints = resolvePlateReaderEndpoints(activeMode, activeCustomUrl);

  const primary = endpoints.find((ep) => !ep.includes(".hf.space")) || "";
  const fallback = endpoints.find((ep) => ep.includes(".hf.space")) ||
    "https://varun-77-vvas-plate-reader.hf.space/api/v1/plates";

  const [ec2Info, hfInfo] = await Promise.all([
    probePlateEngine(primary, timeoutMs),
    probePlateEngine(fallback, timeoutMs),
  ]);

  const ec2Up = Boolean(ec2Info.reachable);
  const hfUp = Boolean(hfInfo.reachable);
  const anyUp = ec2Up || hfUp;
  const activeEngine = ec2Up ? "ec2" : hfUp ? "hf_fallback" : "none";
  const anprSummary = ec2Up ? "EC2 Active" : hfUp ? "HF Fallback (EC2 Off)" : "Offline";

  return res.status(200).json({
    lan_ip: "vercel-cloud",
    phone_camera_url: "https://visitor-vehicle-access-system.vercel.app/phone-camera",
    qr_data_uri: null,
    selected_plate_reader_mode: activeMode,
    selected_plate_reader_url: activeCustomUrl || primary || fallback,
    plate_reader_configured: Boolean(primary || fallback),
    plate_reader_reachable: anyUp,
    ec2_configured: ec2Info.configured,
    ec2_reachable: ec2Up,
    ec2_latency_ms: ec2Info.latency_ms,
    ec2_status: !ec2Info.configured ? "Not Configured" : ec2Up ? "Active" : "Paused / Off",
    hf_configured: hfInfo.configured,
    hf_reachable: hfUp,
    hf_latency_ms: hfInfo.latency_ms,
    hf_status: !hfInfo.configured ? "Not Configured" : hfUp ? (ec2Up ? "Standby (Ready)" : "Active (Fallback)") : "Sleeping / Offline",
    active_anpr_engine: activeEngine,
    anpr_summary: anprSummary,
  });
}
