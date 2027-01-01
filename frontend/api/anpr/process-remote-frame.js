import { callSupabaseRpc } from "./_shared.js";

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-VVAS-User-Id");
  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ detail: "Method not allowed" });

  let state = {};
  try {
    state = (await callSupabaseRpc("vvas_get_gatecam_state", {})) || {};
    await callSupabaseRpc("vvas_set_gatecam_state", { p_state: { consumed: true } });
  } catch {
    state = {};
  }

  const det = state.detection;
  if (!det) {
    return res.status(200).json({
      success: false,
      detected_plate: "",
      confidence: 0,
      processing_time_ms: 0,
      model_name: "Plate Reader (YOLO11l + TrOCR)",
      message: "No plate detected in latest remote snapshot.",
      plate_image_data: state.preview_base64 || null,
      pass_found: false,
      visitor_pass: null,
      engine_used: "none",
    });
  }

  return res.status(200).json({
    ...det,
    plate_image_data: state.preview_base64 || det.plate_image_data || null,
  });
}
