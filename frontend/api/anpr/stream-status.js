import { callSupabaseRpc, parseIncomingPayload } from "./_shared.js";

export const config = {
  api: {
    bodyParser: false,
  },
};

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-VVAS-User-Id");
  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ detail: "Method not allowed" });

  const { fields } = await parseIncomingPayload(req);
  const cleanState = String(fields.state || "connected").trim().toLowerCase();
  const deviceInfo = String(fields.device_info || "Mobile Device");
  const streamMode = String(fields.stream_mode || "snapshot");

  try {
    await callSupabaseRpc("vvas_set_gatecam_state", {
      p_state: {
        stream_state: cleanState,
        stream_mode: streamMode,
        device_info: deviceInfo,
        updated_at: new Date().toISOString(),
      },
    });
  } catch {
    // Non-fatal
  }

  return res.status(200).json({ ok: true, stream_state: cleanState, stream_mode: streamMode });
}
