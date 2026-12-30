import {
  callSupabaseRpc,
  extractValidPlate,
  getSharedServiceSettings,
  invokePlateReader,
  normalizePlateString,
  resolvePlateReaderEndpoints,
} from "./_shared.js";

export const config = {
  api: {
    bodyParser: false,
  },
};

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function parseMultipart(buffer, boundary) {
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

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Plate-Reader-Mode, X-Plate-Reader-Url, X-VVAS-User-Id");
  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ detail: "Method not allowed" });

  const startTime = Date.now();
  const rawBody = await readRawBody(req);
  const contentType = String(req.headers["content-type"] || "");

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
    const shared = await getSharedServiceSettings();
    const hdrMode = String(fields.plate_reader_mode || req.headers["x-plate-reader-mode"] || "").trim().toLowerCase();
    const hdrUrl = String(fields.plate_reader_url || req.headers["x-plate-reader-url"] || "").trim();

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
  if (!skipLog && imageBuffer && imageBuffer.length > 0 && imageBuffer.length <= 450000) {
    try {
      await callSupabaseRpc("vvas_save_anpr_sample", {
        p_plate_number: detectedPlate,
        p_confidence: Math.round(confidence * 100),
        p_image_data: `data:image/jpeg;base64,${imageBuffer.toString("base64")}`,
        p_source: engineUsed,
      });
    } catch {
      // Non-fatal
    }
  }

  let matchingPass = null;
  try {
    matchingPass = await callSupabaseRpc("vvas_match_plate_pass", {
      p_plate: detectedPlate,
    });
  } catch {
    matchingPass = null;
  }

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
