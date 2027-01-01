import { callSupabaseRpc } from "./_shared.js";

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-VVAS-User-Id");
  if (req.method === "OPTIONS") return res.status(200).end();

  try {
    const passes = await callSupabaseRpc("vvas_api_get_passes", {
      p_user_id: 1,
      p_role: "guard",
      p_all_time: false,
    });
    const list = (Array.isArray(passes) ? passes : [])
      .filter((p) => p.vehicle_number && p.status !== "exited" && p.status !== "expired")
      .slice(0, 15)
      .map((p) => ({
        vehicle_number: p.vehicle_number,
        visitor_name: p.visitor_name,
        purpose: p.purpose || "Visitor Visit",
        flat_number: p.resident?.flat_number || "Gate",
      }));
    return res.status(200).json(list);
  } catch {
    return res.status(200).json([]);
  }
}
