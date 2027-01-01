export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-VVAS-User-Id");
  if (req.method === "OPTIONS") return res.status(200).end();
  res.setHeader("Cache-Control", "public, s-maxage=60");

  return res.status(200).json({
    bridge_connected: false,
    bridge_seconds_ago: null,
    seconds_ago: null,
    distance_cm: null,
    vehicle_detected: false,
    source: "vercel_serverless",
  });
}
