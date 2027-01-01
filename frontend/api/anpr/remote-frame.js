import {
  callSupabaseRpc,
  getSharedServiceSettings,
  invokePlateReader,
  parseIncomingPayload,
  resolvePlateReaderEndpoints,
} from "./_shared.js";

export const config = {
  api: {
    bodyParser: false,
  },
};

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, X-Plate-Reader-Mode, X-Plate-Reader-Url, X-VVAS-User-Id"
  );
  if (req.method === "OPTIONS") return res.status(200).end();

  if (req.method === "GET") {
    let state = {};
    try {
      state = (await callSupabaseRpc("vvas_get_gatecam_state", {})) || {};
    } catch {
      state = {};
    }
    const frameId = Number(state.frame_id || 0);
    const sinceFrameId = Number(req.query?.since_frame_id || 0);
    const includePreview =
      String(req.query?.include_preview ?? "true").toLowerCase() !== "false" &&
      !(sinceFrameId > 0 && sinceFrameId === frameId);
    return res.status(200).json({
      has_frame: Boolean(state.has_frame),
      consumed: state.consumed ?? true,
      frame_id: frameId,
      stream_state: state.stream_state || "disconnected",
      stream_mode: state.stream_mode || "snapshot",
      device_info: state.device_info || "GateCam",
      sender_username: state.sender_username || "",
      preview_base64: includePreview ? state.preview_base64 || null : null,
      detection: state.detection || null,
    });
  }

  if (req.method !== "POST") return res.status(405).json({ detail: "Method not allowed" });

  const startTime = Date.now();
  let parsedPayload;
  try {
    parsedPayload = await parseIncomingPayload(req);
  } catch (err) {
    if (err?.statusCode === 413) {
      return res.status(413).json({ detail: err.message });
    }
    return res.status(400).json({ detail: "Failed to parse request payload." });
  }
  const { fields, imageBuffer } = parsedPayload;
  const deviceInfo = String(fields.device_info || "Mobile Camera");
  const streamMode = String(fields.stream_mode || "snapshot");
  const runAnpr = String(fields.run_anpr ?? "true").toLowerCase() !== "false";

  const hdrMode = String(req.headers["x-plate-reader-mode"] || "").trim().toLowerCase();
  const hdrUrl = String(req.headers["x-plate-reader-url"] || "").trim();
  const hasExplicitOverride = Boolean(hdrMode && (hdrMode === "hf" || hdrUrl));

  const [prevState, shared] = await Promise.all([
    callSupabaseRpc("vvas_get_gatecam_state", {}).catch(() => ({})),
    runAnpr && !hasExplicitOverride ? getSharedServiceSettings() : Promise.resolve({}),
  ]);
  const prev = prevState || {};
  const nextFrameId = Number(prev.frame_id || 0) + 1;

  // Lightweight live stream heartbeat (Vercel doesn't relay raw MJPEG video, only Snap ANPR)
  if (!runAnpr) {
    try {
      await callSupabaseRpc("vvas_set_gatecam_state", {
        p_state: {
          frame_id: nextFrameId,
          stream_state: streamMode === "live_stream" ? "streaming" : "connected",
          stream_mode: streamMode,
          device_info: deviceInfo,
          updated_at: new Date().toISOString(),
        },
      });
    } catch {
      // ignore transient state save error
    }
    return res.status(200).json({
      frame_id: nextFrameId,
      detected_plate: "",
      confidence: 0,
      processing_time_ms: Date.now() - startTime,
      pass_found: false,
      engine_used: "none",
      message: "Live stream frame received. Tap Snap to run ANPR.",
    });
  }

  if (!imageBuffer || imageBuffer.length === 0) {
    return res.status(400).json({ detail: "No image uploaded" });
  }


  const mode = hdrMode || shared.plate_reader_mode || "auto";
  const customUrl = hdrUrl || shared.plate_reader_url || "";
  const endpoints = resolvePlateReaderEndpoints(mode, customUrl);

  let detectedPlate = "";
  let confidence = 0.0;
  let engineUsed = "none";
  let errorDetail = null;

  for (const ep of endpoints) {
    try {
      const result = await invokePlateReader(ep, imageBuffer);
      engineUsed = result.engine_used || "ec2";
      if (result.plate) {
        detectedPlate = result.plate;
        confidence = result.confidence || 0.9;
        break;
      }
      errorDetail = null;
      break;
    } catch (err) {
      errorDetail = `ANPR engine unreachable (${err.message})`;
    }
  }

  let matchingPass = null;
  if (detectedPlate) {
    const matchPromise = callSupabaseRpc("vvas_match_plate_pass", { p_plate: detectedPlate }).catch(() => null);
    const savePromise =
      imageBuffer.length <= 450000
        ? callSupabaseRpc("vvas_save_anpr_sample", {
            p_plate_number: detectedPlate,
            p_confidence: Math.round(confidence * 100),
            p_image_data: `data:image/jpeg;base64,${imageBuffer.toString("base64")}`,
            p_source: engineUsed,
          }).catch(() => null)
        : Promise.resolve(null);
    [matchingPass] = await Promise.all([matchPromise, savePromise]);
  }

  const passFound = Boolean(matchingPass && matchingPass.id);
  const previewDataUrl =
    imageBuffer.length <= 140000 ? `data:image/jpeg;base64,${imageBuffer.toString("base64")}` : null;

  const detectionPayload = {
    success: Boolean(detectedPlate),
    detected_plate: detectedPlate,
    confidence,
    processing_time_ms: Date.now() - startTime,
    model_name: "Plate Reader (YOLO11l + TrOCR)",
    message: detectedPlate
      ? passFound
        ? `Plate ${detectedPlate} detected. Active Pass #${matchingPass.id} found.`
        : `Plate ${detectedPlate} detected. Ready for walk-in entry.`
      : errorDetail || "No vehicle license plate recognized in frame.",
    pass_found: passFound,
    visitor_pass: passFound ? matchingPass : null,
    engine_used: engineUsed,
  };

  try {
    await callSupabaseRpc("vvas_set_gatecam_state", {
      p_state: {
        frame_id: nextFrameId,
        has_frame: Boolean(previewDataUrl || detectedPlate),
        consumed: false,
        stream_state: streamMode === "live_stream" ? "streaming" : "connected",
        stream_mode: streamMode,
        device_info: deviceInfo,
        preview_base64: previewDataUrl,
        detection: detectionPayload,
        updated_at: new Date().toISOString(),
      },
    });
  } catch {
    // Non-fatal
  }

  return res.status(200).json({
    frame_id: nextFrameId,
    detected_plate: detectedPlate,
    confidence,
    processing_time_ms: detectionPayload.processing_time_ms,
    pass_found: passFound,
    pass_id: matchingPass?.id || null,
    visitor_name: matchingPass?.visitor_name || null,
    engine_used: engineUsed,
    message: detectionPayload.message,
  });
}
