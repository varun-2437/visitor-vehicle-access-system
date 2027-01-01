import {
  callSupabaseRpc,
  extractValidPlate,
  getSharedServiceSettings,
  invokePlateReader,
  normalizePlateString,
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
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Plate-Reader-Mode, X-Plate-Reader-Url, X-VVAS-User-Id");
  if (req.method === "OPTIONS") return res.status(200).end();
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

  let detectedPlate = "";
  let confidence = 0.0;
  let modelName = "Plate Reader (YOLO11l + TrOCR)";
  let engineUsed = "none";
  let errorDetail = null;

  if (fields.mock_plate && String(fields.mock_plate).trim()) {
    const hint = String(fields.mock_plate).trim();
    detectedPlate = extractValidPlate(hint) || normalizePlateString(hint).slice(0, 11);
    confidence = 0.99;
    modelName = "Simulator / Manual Override";
    engineUsed = "manual";
  } else if (imageBuffer && imageBuffer.length > 0) {
    const hdrMode = String(fields.plate_reader_mode || req.headers["x-plate-reader-mode"] || "").trim().toLowerCase();
    const hdrUrl = String(fields.plate_reader_url || req.headers["x-plate-reader-url"] || "").trim();
    const hasExplicitOverride = Boolean(hdrMode && (hdrMode === "hf" || hdrUrl));
    const shared = hasExplicitOverride ? {} : await getSharedServiceSettings();

    const mode = hdrMode || shared.plate_reader_mode || "auto";
    const customUrl = hdrUrl || shared.plate_reader_url || "";
    const endpoints = resolvePlateReaderEndpoints(mode, customUrl);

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
        const label = ep.includes(".hf.space")
          ? "HF Space"
          : /127\.0\.0\.1|localhost|192\.168\.|10\.|172\./.test(ep)
          ? "Local Mac"
          : "AWS EC2";
        errorDetail = `Plate Reader unreachable at ${label} (${ep}): ${err.message}`;
      }
    }
  }

  const elapsedMs = Math.round((Date.now() - startTime) * 100) / 100;

  if (!detectedPlate) {
    return res.status(200).json({
      success: false,
      detected_plate: "",
      confidence: 0.0,
      processing_time_ms: elapsedMs,
      model_name: modelName,
      message: errorDetail || "No vehicle license plate detected in this image. Please position the camera closer or ensure clear lighting.",
      plate_image_data: null,
      pass_found: false,
      visitor_pass: null,
      engine_used: engineUsed,
    });
  }

  const skipLog = String(fields.skip_sample_log || "").toLowerCase() === "true";
  const shouldSaveSample = !skipLog && imageBuffer && imageBuffer.length > 0 && imageBuffer.length <= 450000;
  const savePromise = shouldSaveSample
    ? callSupabaseRpc("vvas_save_anpr_sample", {
        p_plate_number: detectedPlate,
        p_confidence: Math.round(confidence * 100),
        p_image_data: `data:image/jpeg;base64,${imageBuffer.toString("base64")}`,
        p_source: engineUsed,
      }).catch(() => null)
    : Promise.resolve(null);
  const matchPromise = callSupabaseRpc("vvas_match_plate_pass", {
    p_plate: detectedPlate,
  }).catch(() => null);
  const [, matchingPass] = await Promise.all([savePromise, matchPromise]);

  const passFound = Boolean(matchingPass && matchingPass.id);
  return res.status(200).json({
    success: true,
    detected_plate: detectedPlate,
    confidence,
    processing_time_ms: elapsedMs,
    model_name: modelName,
    message: passFound
      ? `Plate ${detectedPlate} detected. Active Visitor Pass found (#${matchingPass.id}).`
      : `Plate ${detectedPlate} detected. No active pre-approved pass found. Ready for walk-in entry.`,
    plate_image_data: null,
    pass_found: passFound,
    visitor_pass: passFound ? matchingPass : null,
    engine_used: engineUsed,
  });
}
