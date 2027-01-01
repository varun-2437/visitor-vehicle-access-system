import { callSupabaseRpc } from "./_shared.js";

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-VVAS-User-Id");
  if (req.method === "OPTIONS") return res.status(200).end();

  try {
    const logs = await callSupabaseRpc("vvas_api_get_logs", { p_all_time: true });
    const mapped = (Array.isArray(logs) ? logs : []).slice(0, 100).map((l) => ({
      id: l.id,
      pass_id: l.visitor_pass?.id || l.visitor_pass_id || null,
      vehicle_number: l.visitor_pass?.vehicle_number || l.vehicle_number || "—",
      visitor_name: l.visitor_pass?.visitor_name || l.visitor_name || "Walk-in",
      purpose: l.purpose || l.visitor_pass?.purpose || (l.access_method === "rfid" ? "Pre-Registered RFID" : "Gate Entry"),
      resident_name: l.visitor_pass?.resident?.full_name || "—",
      flat_number: l.visitor_pass?.resident?.flat_number || "Gate",
      action: l.action || "entry",
      guard_name: l.guard?.full_name || "Guard",
      timestamp: l.timestamp,
    }));
    return res.status(200).json(mapped);
  } catch {
    return res.status(200).json([]);
  }
}
