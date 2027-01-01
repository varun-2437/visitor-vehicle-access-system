"""
ANPR (Automatic Number Plate Recognition) Route
Handles data reception for the AI plate detection model and gate verification.
The AI model receives input data via:
  1. Live Camera Snapshot / Multipart Image Upload (raw bytes / OpenCV BGR)
  2. Base64 Encoded Image Payload
  3. External Edge Hardware Trigger (CCTV / RTSP / Raspberry Pi)
"""

import os
import re
import io
import json
import time
import base64
import socket
import asyncio
import threading
import urllib.request
import requests as _requests
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from typing import Optional, List
from fastapi import APIRouter, Depends, HTTPException, Request, UploadFile, File, Form
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import StreamingResponse
from fastapi.security import OAuth2PasswordBearer
from jose import JWTError, jwt
from sqlalchemy.orm import Session

from database import get_db, SessionLocal
from models import User, VisitorPass, AccessLog, PassStatus, LogAction
from config import SECRET_KEY, ALGORITHM

SUPABASE_URL = os.getenv("SUPABASE_URL", "https://dvwrtqhwzzwdgfanimnd.supabase.co").rstrip("/")
SUPABASE_ANON_KEY = os.getenv(
    "SUPABASE_ANON_KEY",
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImR2d3J0cWh3enp3ZGdmYW5pbW5kIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU2MDcxOTUsImV4cCI6MjExMTE4MzE5NX0.YESpcBuvs-sus1REZCF5VQJzLaYeQo9gl8-aDQvNWag",
)


_http_session = _requests.Session()
_probe_pool = ThreadPoolExecutor(max_workers=4)
_bg_sample_pool = ThreadPoolExecutor(max_workers=2)
_MAX_UPLOAD_BYTES = 15 * 1024 * 1024
_lan_ip_cache = {"ip": None, "ts": 0.0}
_qr_cache = {"url": None, "data_uri": None}
_probe_cache_lock = threading.Lock()
_probe_cache = {}
_PROBE_CACHE_TTL = 15.0
_frame_lock = threading.Lock()


def _supabase_rpc(name: str, payload: dict):
    resp = _http_session.post(
        f"{SUPABASE_URL}/rest/v1/rpc/{name}",
        headers={
            "apikey": SUPABASE_ANON_KEY,
            "Authorization": f"Bearer {SUPABASE_ANON_KEY}",
            "Content-Type": "application/json",
        },
        json=payload or {},
        timeout=10,
    )
    resp.raise_for_status()
    return resp.json()


class _SupaPass:
    pass


def _supa_pass_obj(p: dict):
    mp = _SupaPass()
    mp.id = p.get("id")
    mp.visitor_name = p.get("visitor_name") or "—"
    mp.vehicle_number = p.get("vehicle_number")
    mp.purpose = p.get("purpose")
    mp.status = (p.get("status") or "not_inside").lower()
    mp.qr_token = p.get("qr_token")
    mp.resident_id = p.get("resident_id") or 1
    mp.created_at = p.get("created_at") or datetime.utcnow()
    mp.expires_at = p.get("expires_at") or datetime.utcnow()
    raw_res = p.get("resident") if isinstance(p.get("resident"), dict) else {}
    res_name = raw_res.get("full_name") or p.get("resident_name") or "Host"
    res_flat = raw_res.get("flat_number") or p.get("flat_number") or "Gate"
    mp.resident = {
        "id": raw_res.get("id") or mp.resident_id,
        "username": raw_res.get("username") or p.get("resident_username") or f"user_{mp.resident_id}",
        "email": raw_res.get("email") or p.get("resident_email") or "resident@vvas.local",
        "full_name": res_name,
        "role": raw_res.get("role") or p.get("resident_role") or "resident",
        "flat_number": res_flat,
        "is_approved": True,
        "approval_status": "approved",
        "rejection_reason": None,
        "created_at": raw_res.get("created_at") or mp.created_at,
    }
    mp.resident_name = res_name
    mp.flat_number = res_flat
    mp.qr_image_path = p.get("qr_image_path")
    return mp


def _match_pass_supabase(clean_detected: str):
    if not clean_detected:
        return None
    try:
        matched = _supabase_rpc("vvas_match_plate_pass", {"p_plate": clean_detected})
        if isinstance(matched, dict) and matched.get("id"):
            return _supa_pass_obj(matched)
        if matched is None or matched == {}:
            return None
    except Exception:
        pass
    try:
        supa_passes = _supabase_rpc(
            "vvas_api_get_passes",
            {"p_user_id": 1, "p_role": "admin", "p_from_date": None, "p_to_date": None, "p_all_time": True},
        )
        if isinstance(supa_passes, list):
            for p in supa_passes:
                v_num = p.get("vehicle_number")
                if v_num and normalize_plate_string(v_num) == clean_detected:
                    status = (p.get("status") or "").lower()
                    if status in ("not_inside", "in_campus", "approved"):
                        return _supa_pass_obj(p)
    except Exception as supa_err:
        print(f"⚠️ Supabase pass lookup failed: {supa_err}")
    return None
from schemas import (
    ANPRDetectResponse,
    ANPRLogRequest,
    QRVerifyResponse,
    VisitorPassResponse,
)
from auth import require_role, resolve_supabase_user
from routes.qr import generate_qr_code_file

router = APIRouter(prefix="/api/anpr", tags=["ANPR Plate Recognition"])
optional_oauth2 = OAuth2PasswordBearer(tokenUrl="/api/auth/login", auto_error=False)


def get_optional_user(
    request: Request,
    token: Optional[str] = Depends(optional_oauth2),
    db: Session = Depends(get_db),
) -> Optional[User]:
    if not token:
        return None
    if token == "vvas-supabase-session" or token.startswith("supabase-"):
        return resolve_supabase_user(request, token, cache_ttl=15.0)
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        username: str = payload.get("sub")
        if not username:
            return None
        return db.query(User).filter(User.username == username).first()
    except JWTError:
        return None


# In-memory storage for remote phone camera live feed & snapshots
latest_remote_frame = {
    "image_bytes": None,
    "preview_base64": None,
    "preview_frame_id": -1,
    "timestamp": None,
    "device_info": "Unknown Phone",
    "frame_id": 0,
    "consumed": True,
    "detection": None,
    "stream_state": "disconnected",  # "disconnected", "connected", "streaming", "paused"
    "sender_username": None,
    "sender_name": None,
    "last_heartbeat": None,
    "stream_mode": "snapshot",
}
frame_condition = threading.Condition()
_bg_anpr_lock = threading.Lock()
_bg_anpr_running = False
_bg_anpr_last_run = 0.0

# ─── ANPR Inference uses Plate Reader HTTP Service (YOLOv8 + TrOCR on :7860) ───

def get_lan_ip():
    """Retrieve LAN IP (cached for 60s) so phones on the same Wi-Fi can connect."""
    now = time.time()
    if _lan_ip_cache["ip"] and (now - _lan_ip_cache["ts"]) < 60.0:
        return _lan_ip_cache["ip"]
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(('10.255.255.255', 1))
        ip = s.getsockname()[0]
    except Exception:
        ip = '127.0.0.1'
    finally:
        s.close()
    _lan_ip_cache["ip"] = ip
    _lan_ip_cache["ts"] = now
    return ip

# Strict Plate Validation Patterns (Indian RTO & Bharat BH Series)
STANDARD_PLATE_EXACT = re.compile(r'^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{3,4}$')
BH_PLATE_EXACT = re.compile(r'^\d{2}BH\d{4}[A-Z]{1,2}$')
INDIAN_PLATE_PATTERN = re.compile(
    r'(?:[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{3,4}|\d{2}BH\d{4}[A-Z]{1,2})'
)


def normalize_plate_string(raw_text: str) -> str:
    """Normalize plate text: remove spaces, punctuation, special symbols, uppercase."""
    if not raw_text:
        return ""
    clean = re.sub(r'[^A-Za-z0-9]', '', raw_text).upper()
    return clean


def extract_valid_plate(raw_text: str) -> str:
    """
    Strictly validates and extracts only genuine number-plate formatted strings (6-11 chars).
    Rejects long garbage OCR strings (e.g. keyboards, paragraphs, plain words).
    """
    clean = normalize_plate_string(raw_text)
    if not clean or len(clean) < 6 or len(clean) > 16:
        return ""
    if STANDARD_PLATE_EXACT.fullmatch(clean) or BH_PLATE_EXACT.fullmatch(clean):
        return clean if 6 <= len(clean) <= 11 else ""
    match = INDIAN_PLATE_PATTERN.search(clean)
    if match:
        candidate = match.group(0)
        if 6 <= len(candidate) <= 11:
            return candidate
    return ""


def run_anpr_inference(
    image_bytes: Optional[bytes] = None,
    manual_hint: Optional[str] = None,
    allow_slow_ocr: bool = True,
    save_sample: bool = True,
    plate_reader_mode: Optional[str] = None,
    plate_reader_url: Optional[str] = None,
) -> dict:
    """
    Real AI Model Ingestion & Inference:
    1. Uses Fast-ALPR (YOLOv9 + CCT-S-v2 Transformer) for plate localization & OCR.
    2. Optional Pytesseract / EasyOCR fallback on single snapshots.
    3. Strictly validates plate format so arbitrary text/large strings are ignored.
    """
    start_time = time.time()
    detected_plate = ""
    confidence = 0.0
    model_name = "Plate Reader (YOLO11l + TrOCR)"
    preview_base64 = None
    error_detail = None
    engine_used = "none"

    if manual_hint and manual_hint.strip():
        detected_plate = extract_valid_plate(manual_hint) or normalize_plate_string(manual_hint)[:11]
        confidence = 0.99
        model_name = "Simulator / Manual Override"
        engine_used = "manual"

    elif image_bytes and len(image_bytes) > 0:
        # ── Tier 0: Plate Reader HTTP Service (Runtime/Header Override or EC2 -> HF failover) ──
        if allow_slow_ocr:
            send_bytes = _downscale_for_anpr(image_bytes, max_dim=1280)
            endpoints = _resolve_plate_reader_endpoints(plate_reader_mode, plate_reader_url)

            for ep in endpoints:
                ep_kind = "hf_fallback" if ".hf.space" in ep else ("mac_local" if any(h in ep for h in ("127.0.0.1", "localhost", "192.168.", "10.", "172.")) else "ec2")
                try:
                    plate_res = _invoke_plate_reader(ep, send_bytes, allow_slow_ocr, start_time, save_sample=save_sample)
                    if plate_res:
                        return plate_res
                    # Engine responded cleanly with 0 plates — don't falsely report prior connect error
                    engine_used = ep_kind
                    error_detail = None
                    break
                except Exception as e:
                    print(f"[Plate Reader Service Note] ({ep}): {e}")
                    label = "HF Space" if ep_kind == "hf_fallback" else ("Local Mac" if ep_kind == "mac_local" else "AWS EC2")
                    error_detail = (
                        f"Plate Reader service unreachable at {label} ({ep}). "
                        "Check Settings or System Health to verify active ANPR nodes."
                    )

    elapsed_ms = round((time.time() - start_time) * 1000, 2)

    return {
        "plate": detected_plate,
        "confidence": round(confidence, 2) if confidence > 0 else 0.0,
        "processing_time_ms": elapsed_ms,
        "model_name": model_name,
        "preview_base64": preview_base64,
        "success": bool(detected_plate),
        "error_detail": error_detail,
        "engine_used": engine_used,
    }


@router.post("/detect-plate", response_model=ANPRDetectResponse)
async def detect_vehicle_plate(
    request: Request,
    file: Optional[UploadFile] = File(None),
    image_base64: Optional[str] = Form(None),
    mock_plate: Optional[str] = Form(None),
    skip_sample_log: bool = Form(False),
    plate_reader_mode: Optional[str] = Form(None),
    plate_reader_url: Optional[str] = Form(None),
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user),
):
    """
    Receives camera frame or vehicle photo for ANPR AI plate recognition,
    extracts the number plate, and looks up matching pre-approved visitor passes.
    """
    image_bytes = None
    hdr_mode = (plate_reader_mode or request.headers.get("X-Plate-Reader-Mode") or "").strip().lower() or None
    hdr_url = (plate_reader_url or request.headers.get("X-Plate-Reader-Url") or "").strip() or None

    # Case 1: Image sent as multipart file upload (from guard camera or file chooser)
    if file:
        image_bytes = await file.read(_MAX_UPLOAD_BYTES + 1)
        if len(image_bytes) > _MAX_UPLOAD_BYTES:
            raise HTTPException(status_code=413, detail="Uploaded image exceeds 15 MB limit.")
    # Case 2: Image sent as base64 string (from live webcam canvas)
    elif image_base64:
        if "," in image_base64:
            image_base64 = image_base64.split(",")[1]
        try:
            image_bytes = base64.b64decode(image_base64)
        except Exception:
            pass

    # Process blocking model inference in worker threadpool so Uvicorn never freezes health checks
    inference_result = await run_in_threadpool(
        run_anpr_inference,
        image_bytes=image_bytes,
        manual_hint=mock_plate,
        save_sample=not skip_sample_log,
        plate_reader_mode=hdr_mode,
        plate_reader_url=hdr_url,
    )

    detected_plate = inference_result["plate"]

    if not detected_plate:
        return ANPRDetectResponse(
            success=False,
            detected_plate="",
            confidence=0.0,
            processing_time_ms=inference_result["processing_time_ms"],
            model_name=inference_result["model_name"],
            message=inference_result.get("error_detail") or "No vehicle license plate detected in this image. Please position the camera closer or ensure clear lighting.",
            plate_image_data=inference_result.get("preview_base64"),
            pass_found=False,
            visitor_pass=None,
            engine_used=inference_result.get("engine_used", "none"),
        )

    # ── Database Lookup: Check if an approved visitor pass exists for this plate ──
    clean_detected = normalize_plate_string(detected_plate)
    matching_pass = await run_in_threadpool(_match_pass_supabase, clean_detected)

    pass_found = matching_pass is not None
    message = (
        f"Plate {detected_plate} detected. Active Visitor Pass found (#{matching_pass.id if matching_pass else ''})."
        if pass_found
        else f"Plate {detected_plate} detected. No active pre-approved pass found. Ready for walk-in entry."
    )

    return ANPRDetectResponse(
        success=True,
        detected_plate=detected_plate,
        confidence=inference_result["confidence"],
        processing_time_ms=inference_result["processing_time_ms"],
        model_name=inference_result["model_name"],
        message=message,
        plate_image_data=inference_result.get("preview_base64"),
        pass_found=pass_found,
        visitor_pass=matching_pass,
        engine_used=inference_result.get("engine_used", "ec2"),
    )


@router.post("/log-entry-exit", response_model=QRVerifyResponse)
def log_anpr_entry_exit(
    data: ANPRLogRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role("guard", "admin")),
):
    """
    Logs vehicle access (entry or exit) directly to Supabase based on the number plate.
    Checks verified permanent vehicles (Parent/Faculty) first, then active passes, then walk-in.
    """
    raw_clean = normalize_plate_string(data.vehicle_number)
    valid_plate = extract_valid_plate(data.vehicle_number)
    if not raw_clean or (not valid_plate and not data.pass_id):
        raise HTTPException(
            status_code=400,
            detail="Invalid vehicle number plate format. Please capture or enter a valid plate (e.g. MH14DX5842).",
        )
    clean_plate = valid_plate or raw_clean
    action = (data.action or "entry").lower()

    # 1. Check active/specific visitor pass in Supabase
    matched = None
    try:
        supa_passes = _supabase_rpc(
            "vvas_api_get_passes",
            {"p_user_id": 1, "p_role": "admin", "p_from_date": None, "p_to_date": None, "p_all_time": True},
        )
        if isinstance(supa_passes, list):
            if data.pass_id:
                matched = next((p for p in supa_passes if p.get("id") == data.pass_id), None)
            if not matched:
                for p in supa_passes:
                    if p.get("vehicle_number") and normalize_plate_string(p.get("vehicle_number")) == clean_plate:
                        st = (p.get("status") or "").lower()
                        if action == "entry" and st in ("not_inside", "approved"):
                            matched = p
                            break
                        if action == "exit" and st in ("in_campus", "used"):
                            matched = p
                            break
    except Exception as supa_err:
        print(f"⚠️ Supabase log-entry-exit pass lookup failed: {supa_err}")

    if matched and matched.get("qr_token"):
        st = (matched.get("status") or "").lower()
        if action == "entry" and st == "in_campus":
            raise HTTPException(
                status_code=400,
                detail=f"Vehicle {clean_plate} is already inside campus. Switch to Vehicle Exit to log exit.",
            )
        if action == "exit" and st not in ("in_campus", "used"):
            raise HTTPException(
                status_code=400,
                detail=f"Cannot log EXIT: Vehicle {clean_plate} is not currently inside campus.",
            )
        res = _supabase_rpc(
            "vvas_verify_qr",
            {"p_qr_token": matched["qr_token"], "p_action": action, "p_scanned_by": current_user.id or 5},
        )
        vp = res.get("visitor_pass") if isinstance(res, dict) else None
        _enqueue_gate_open(action=action, plate=clean_plate, source="anpr")
        return QRVerifyResponse(
            valid=bool(res.get("valid", True)) if isinstance(res, dict) else True,
            message=(res.get("message") if isinstance(res, dict) else None)
            or f"ANPR Verified: Vehicle {clean_plate} logged as {action.upper()}.",
            visitor_pass=_supa_pass_obj(vp) if isinstance(vp, dict) else _supa_pass_obj(matched),
        )

    # 2. Check verified permanent vehicle (Parent / Faculty)
    try:
        pv = _supabase_rpc("vvas_lookup_permanent_plate", {"p_vehicle_number": clean_plate})
        if isinstance(pv, dict) and pv.get("is_valid"):
            logged = _supabase_rpc(
                "vvas_log_permanent_vehicle_access",
                {"p_id": pv["id"], "p_action": action, "p_scanned_by": current_user.id or 5, "p_access_method": "anpr"},
            )
            _enqueue_gate_open(action=action, plate=clean_plate, source="anpr_permanent")
            return QRVerifyResponse(
                valid=True,
                message=(logged.get("message") if isinstance(logged, dict) else None)
                or f"Permanent Vehicle {clean_plate} logged as {action.upper()}.",
                visitor_pass=None,
            )
    except Exception as pv_err:
        print(f"⚠️ Supabase permanent lookup failed: {pv_err}")

    # 3. No pass & no verified permanent vehicle: block EXIT without active ENTRY
    if action == "exit":
        raise HTTPException(
            status_code=400,
            detail=f"Cannot log EXIT: Vehicle {clean_plate} has no active ENTRY inside campus.",
        )

    # 4. Walk-in ENTRY via Supabase
    manual_res = _supabase_rpc(
        "vvas_api_manual_entry",
        {
            "p_visitor_name": data.visitor_name or f"Visitor ({clean_plate})",
            "p_vehicle_number": clean_plate,
            "p_purpose": data.purpose or "ANPR Automated Gate Entry",
            "p_action": "entry",
            "p_scanned_by": current_user.id or 5,
        },
    )
    vp = manual_res.get("visitor_pass") if isinstance(manual_res, dict) else None
    _enqueue_gate_open(action="entry", plate=clean_plate, source="anpr_walkin")
    return QRVerifyResponse(
        valid=True,
        message=(manual_res.get("message") if isinstance(manual_res, dict) else None)
        or f"ANPR Auto-Registration: Vehicle {clean_plate} logged as ENTRY.",
        visitor_pass=_supa_pass_obj(vp) if isinstance(vp, dict) else None,
    )


def _downscale_for_anpr(image_bytes: bytes, max_dim: int = 1280) -> bytes:
    """Resize oversized uploads before sending to CPU ANPR so 12MP phone shots run fast."""
    try:
        import io as _io
        from PIL import Image as _PilImage, ImageOps as _ImageOps

        with _PilImage.open(_io.BytesIO(image_bytes)) as img:
            w, h = img.size
            if max(w, h) <= max_dim:
                return image_bytes
            img = _ImageOps.exif_transpose(img).convert("RGB")
            w, h = img.size
            if max(w, h) > max_dim:
                scale = max_dim / float(max(w, h))
                img = img.resize((max(1, int(w * scale)), max(1, int(h * scale))), _PilImage.Resampling.BILINEAR)
                buf = _io.BytesIO()
                img.save(buf, format="JPEG", quality=88)
                return buf.getvalue()
    except Exception:
        pass
    return image_bytes


def _save_anpr_sample_sync(plate_num: str, conf_pct: float, image_uri: str, source: str) -> None:
    try:
        _supabase_rpc("vvas_save_anpr_sample", {
            "p_plate_number": plate_num,
            "p_confidence": conf_pct,
            "p_image_data": image_uri,
            "p_source": source,
        })
    except Exception:
        pass


def _save_anpr_sample(plate_num: str, conf_pct: float, image_uri: str, source: str) -> None:
    try:
        _bg_sample_pool.submit(_save_anpr_sample_sync, plate_num, conf_pct, image_uri, source)
    except Exception:
        pass


def _invoke_plate_reader(
    endpoint_url: str,
    send_bytes: bytes,
    allow_slow_ocr: bool,
    start_time: float,
    save_sample: bool = True,
):
    if ".hf.space" in endpoint_url:
        hf_base = endpoint_url.split("/api/")[0].rstrip("/")
        up_resp = _http_session.post(
            f"{hf_base}/gradio_api/upload",
            files={"files": ("snapshot.jpg", send_bytes, "image/jpeg")},
            timeout=(4, 25),
        )
        up_resp.raise_for_status()
        up_path = up_resp.json()[0]
        call_resp = _http_session.post(
            f"{hf_base}/gradio_api/call/infer_plate_gradio",
            json={"data": [{"path": up_path}]},
            timeout=(4, 25),
        )
        call_resp.raise_for_status()
        event_id = call_resp.json()["event_id"]
        sse_resp = _http_session.get(
            f"{hf_base}/gradio_api/call/infer_plate_gradio/{event_id}",
            timeout=(4, 65),
            stream=True,
        )
        sse_resp.raise_for_status()
        hf_plates = []
        try:
            for raw_line in sse_resp.iter_lines(decode_unicode=True):
                if raw_line and raw_line.startswith("data:"):
                    payload = json.loads(raw_line[5:].strip())
                    if isinstance(payload, list) and payload and isinstance(payload[0], dict):
                        hf_plates = payload[0].get("plates") or []
                        break
        finally:
            sse_resp.close()
        if not hf_plates:
            return None
        best = max(hf_plates, key=lambda p: float(p.get("confidence", 0)))
        plate_num = best.get("number")
        conf_pct = float(best.get("confidence", 0))
        crop_uri = best.get("crop") or f"data:image/jpeg;base64,{base64.b64encode(send_bytes).decode('ascii')}"
        if save_sample:
            _save_anpr_sample(plate_num, conf_pct, crop_uri, "hf_space")
        return {
            "plate": plate_num,
            "confidence": conf_pct / 100.0,
            "processing_time_ms": round((time.time() - start_time) * 1000, 2),
            "model_name": "Plate Reader (YOLO11l + TrOCR • HF Backup)",
            "preview_base64": None,
            "success": True,
            "engine_used": "hf_fallback",
        }

    pr_resp = _http_session.post(
        endpoint_url,
        files={"photo": ("snapshot.jpg", send_bytes, "image/jpeg")},
        data={"mode": "photo" if allow_slow_ocr else "camera"},
        timeout=(2.5, 90),
    )
    pr_resp.raise_for_status()
    pr_data = pr_resp.json()
    cands = pr_data.get("plates") or []
    if not cands:
        return None
    conf_map = pr_data.get("confidence") or {}
    cand_plate = max(cands, key=lambda p: float(conf_map.get(p, 0)))
    cand_conf_pct = float(conf_map.get(cand_plate, 0))
    if save_sample:
        _save_anpr_sample(
            cand_plate,
            cand_conf_pct,
            f"data:image/jpeg;base64,{base64.b64encode(send_bytes).decode('ascii')}",
            "plate_reader",
        )
    return {
        "plate": cand_plate,
        "confidence": cand_conf_pct / 100.0,
        "processing_time_ms": round((time.time() - start_time) * 1000, 2),
        "model_name": "Plate Reader (YOLO11l + TrOCR)",
        "preview_base64": None,
        "success": True,
        "engine_used": "ec2",
    }


def _probe_plate_engine(url: str, timeout_sec: float = 2.5, use_cache: bool = True) -> dict:
    if not url:
        return {"configured": False, "reachable": False, "latency_ms": None, "status_code": None}
    now = time.time()
    if use_cache:
        with _probe_cache_lock:
            cached = _probe_cache.get(url)
            if cached and (now - cached[0]) < _PROBE_CACHE_TTL:
                return cached[1]
    t0 = time.time()
    is_hf = ".hf.space" in url
    base = url.split("/api/")[0].rstrip("/")
    probe_url = f"{base}/gradio_api/info" if is_hf else f"{base}/"
    try:
        r = _http_session.get(probe_url, timeout=(min(timeout_sec, 2.5), timeout_sec))
        # For Gradio 5 HF Space, /gradio_api/info returns 200 when active; 503 means paused/building
        reachable = 200 <= r.status_code < 400
        if is_hf and r.status_code == 404:
            r2 = _http_session.get(f"{base}/", timeout=(min(timeout_sec, 2.5), timeout_sec))
            reachable = 200 <= r2.status_code < 400
            r = r2
        result = {
            "configured": True,
            "reachable": reachable,
            "latency_ms": round((time.time() - t0) * 1000),
            "status_code": r.status_code,
        }
    except Exception:
        result = {"configured": True, "reachable": False, "latency_ms": None, "status_code": None}
    with _probe_cache_lock:
        _probe_cache[url] = (time.time(), result)
    return result


_service_config_lock = threading.Lock()
_RUNTIME_SERVICE_CONFIG = {
    "plate_reader_mode": "auto",
    "plate_reader_url": "",
    "last_synced": 0.0,
}
_HF_DEFAULT_URL = "https://varun-77-vvas-plate-reader.hf.space/api/v1/plates"


def _sync_service_config_from_supabase(force: bool = False):
    now = time.time()
    with _service_config_lock:
        if not force and (now - _RUNTIME_SERVICE_CONFIG["last_synced"] < 30.0):
            return
    try:
        data = _supabase_rpc("vvas_get_service_settings", {})
        if isinstance(data, dict):
            with _service_config_lock:
                _RUNTIME_SERVICE_CONFIG["plate_reader_mode"] = str(data.get("plate_reader_mode") or "auto").strip().lower()
                _RUNTIME_SERVICE_CONFIG["plate_reader_url"] = _normalize_plate_endpoint(str(data.get("plate_reader_url") or ""))
                _RUNTIME_SERVICE_CONFIG["last_synced"] = time.time()
    except Exception:
        with _service_config_lock:
            _RUNTIME_SERVICE_CONFIG["last_synced"] = time.time()


def _normalize_plate_endpoint(raw_url: str) -> str:
    clean = (raw_url or "").strip().rstrip("/")
    if not clean:
        return ""
    if not clean.startswith("http://") and not clean.startswith("https://"):
        clean = f"http://{clean}"
    if "/api/" not in clean:
        clean = f"{clean}/api/v1/plates"
    return clean


def _resolve_plate_reader_endpoints(
    override_mode: Optional[str] = None,
    override_url: Optional[str] = None,
) -> List[str]:
    _sync_service_config_from_supabase()
    with _service_config_lock:
        mode = (override_mode or _RUNTIME_SERVICE_CONFIG["plate_reader_mode"] or "auto").strip().lower()
        custom_url = _normalize_plate_endpoint(override_url or _RUNTIME_SERVICE_CONFIG["plate_reader_url"] or "")

    primary = os.getenv("PLATE_READER_URL", "http://127.0.0.1:7860/api/v1/plates").strip()
    fallback = os.getenv("PLATE_READER_FALLBACK_URL", _HF_DEFAULT_URL).strip() or _HF_DEFAULT_URL

    if mode == "hf":
        return [fallback]
    if mode in ("aws", "mac", "custom") and custom_url:
        return [custom_url]
    if mode == "aws" and primary:
        return [primary]
    if mode == "mac":
        return [custom_url or "http://127.0.0.1:7860/api/v1/plates"]

    endpoints = []
    for ep in (primary, fallback):
        if ep and ep not in endpoints:
            endpoints.append(ep)
    return endpoints


@router.get("/service-config")
def get_service_config():
    with _service_config_lock:
        mode = _RUNTIME_SERVICE_CONFIG["plate_reader_mode"]
        url = _RUNTIME_SERVICE_CONFIG["plate_reader_url"]
    return {
        "plate_reader_mode": mode,
        "plate_reader_url": url,
        "effective_endpoints": _resolve_plate_reader_endpoints(),
    }


@router.post("/service-config")
def update_service_config(payload: dict):
    mode = str(payload.get("plate_reader_mode") or "auto").strip().lower()
    if mode not in ("auto", "aws", "mac", "hf", "custom"):
        raise HTTPException(status_code=400, detail="Unsupported plate_reader_mode")
    raw_url = str(payload.get("plate_reader_url") or "").strip()
    normalized = _normalize_plate_endpoint(raw_url) if raw_url else ""
    if mode in ("mac", "custom") and not normalized:
        raise HTTPException(status_code=400, detail="Valid IP or URL is required for the selected mode")

    with _service_config_lock:
        _RUNTIME_SERVICE_CONFIG["plate_reader_mode"] = mode
        _RUNTIME_SERVICE_CONFIG["plate_reader_url"] = normalized
        _RUNTIME_SERVICE_CONFIG["last_synced"] = time.time()

    try:
        _supabase_rpc(
            "vvas_set_service_settings",
            {
                "p_backend_mode": str(payload.get("backend_mode") or "auto"),
                "p_backend_url": str(payload.get("backend_url") or ""),
                "p_plate_reader_mode": mode,
                "p_plate_reader_url": normalized,
            },
        )
    except Exception:
        pass

    return {
        "ok": True,
        "plate_reader_mode": mode,
        "plate_reader_url": normalized,
        "effective_endpoints": _resolve_plate_reader_endpoints(),
    }


@router.get("/network-info")
def get_network_info(request: Request, wake: bool = False, include_qr: bool = True):
    """Returns phone cam URL and cached parallel per-engine ANPR reachability."""
    lan_ip = get_lan_ip()
    frontend_url = os.getenv("FRONTEND_URL", "").strip().rstrip("/")
    if not frontend_url and os.getenv("RAILWAY_ENVIRONMENT"):
        frontend_url = "https://visitor-vehicle-access-system.vercel.app"
    phone_url = f"{frontend_url}/phone-camera" if frontend_url else f"http://{lan_ip}:5173/phone-camera"
    qr_data_uri = None
    if include_qr:
        if _qr_cache["url"] != phone_url or not _qr_cache["data_uri"]:
            _qr_cache["url"] = phone_url
            _qr_cache["data_uri"] = generate_qr_code_file(phone_url)
        qr_data_uri = _qr_cache["data_uri"]

    hdr_mode = (request.headers.get("X-Plate-Reader-Mode") or "").strip().lower() or None
    hdr_url = (request.headers.get("X-Plate-Reader-Url") or "").strip() or None
    if not (hdr_mode and (hdr_mode == "hf" or hdr_url)):
        _sync_service_config_from_supabase()
    with _service_config_lock:
        active_mode = hdr_mode or _RUNTIME_SERVICE_CONFIG["plate_reader_mode"]
        active_custom_url = _normalize_plate_endpoint(hdr_url or _RUNTIME_SERVICE_CONFIG["plate_reader_url"] or "")

    primary = active_custom_url if active_mode in ("aws", "mac", "custom") and active_custom_url else os.getenv("PLATE_READER_URL", "").strip()
    fallback = os.getenv("PLATE_READER_FALLBACK_URL", _HF_DEFAULT_URL).strip()
    timeout_sec = 6.0 if wake else 2.5

    ec2_fut = _probe_pool.submit(_probe_plate_engine, primary, timeout_sec, not wake)
    hf_fut = _probe_pool.submit(_probe_plate_engine, fallback, timeout_sec, not wake)
    ec2_info = ec2_fut.result()
    hf_info = hf_fut.result()

    ec2_up = bool(ec2_info["reachable"])
    hf_up = bool(hf_info["reachable"])
    any_up = ec2_up or hf_up
    active_engine = "ec2" if ec2_up else ("hf_fallback" if hf_up else "none")
    anpr_summary = "EC2 Active" if ec2_up else ("HF Fallback (EC2 Off)" if hf_up else "Offline")

    ec2_status = "Not Configured" if not ec2_info["configured"] else ("Active" if ec2_up else "Paused / Off")
    if not hf_info["configured"]:
        hf_status = "Not Configured"
    elif hf_up:
        hf_status = "Standby (Ready)" if ec2_up else "Active (Fallback)"
    else:
        hf_status = "Sleeping / Offline"

    return {
        "lan_ip": lan_ip,
        "phone_camera_url": phone_url,
        "qr_data_uri": qr_data_uri,
        "selected_plate_reader_mode": active_mode,
        "selected_plate_reader_url": active_custom_url or primary,
        "plate_reader_configured": bool(primary or fallback),
        "plate_reader_reachable": any_up,
        "ec2_configured": ec2_info["configured"],
        "ec2_reachable": ec2_up,
        "ec2_latency_ms": ec2_info["latency_ms"],
        "ec2_status": ec2_status,
        "hf_configured": hf_info["configured"],
        "hf_reachable": hf_up,
        "hf_latency_ms": hf_info["latency_ms"],
        "hf_status": hf_status,
        "active_anpr_engine": active_engine,
        "anpr_summary": anpr_summary,
    }


@router.post("/stream-status")
def update_remote_stream_status(
    state: str = Form(...),  # "connected", "streaming", "paused", "disconnected"
    device_info: Optional[str] = Form("Mobile Device"),
    stream_mode: Optional[str] = Form("live_stream"),
    current_user: Optional[User] = Depends(get_optional_user),
):
    """Updates remote phone camera connection state for the web ANPR status indicator."""
    global latest_remote_frame
    allowed_states = {"connected", "streaming", "paused", "disconnected"}
    clean_state = state.strip().lower()
    if clean_state not in allowed_states:
        raise HTTPException(status_code=400, detail=f"Invalid stream state: {state}")

    if current_user and current_user.role not in ("camera", "guard", "admin"):
        raise HTTPException(status_code=403, detail="Only camera, guard, or admin accounts can stream gate feeds.")

    now_iso = datetime.utcnow().isoformat()
    latest_remote_frame["stream_state"] = clean_state
    latest_remote_frame["stream_mode"] = stream_mode or "live_stream"
    latest_remote_frame["device_info"] = device_info or latest_remote_frame.get("device_info") or "Mobile Device"

    if current_user:
        latest_remote_frame["sender_username"] = current_user.username
        latest_remote_frame["sender_name"] = current_user.full_name

    if clean_state == "disconnected":
        latest_remote_frame["last_heartbeat"] = None
    else:
        latest_remote_frame["last_heartbeat"] = now_iso

    return {
        "stream_state": latest_remote_frame["stream_state"],
        "sender_username": latest_remote_frame["sender_username"],
        "sender_name": latest_remote_frame["sender_name"],
        "device_info": latest_remote_frame["device_info"],
        "timestamp": now_iso,
    }


def _serialize_pass_dict(p: Optional[VisitorPass]) -> Optional[dict]:
    if not p:
        return None
    res = p.resident
    if isinstance(res, dict):
        res_dict = {
            "id": res.get("id"),
            "username": res.get("username"),
            "full_name": res.get("full_name"),
            "flat_number": res.get("flat_number"),
        }
    elif res:
        res_dict = {
            "id": res.id,
            "username": res.username,
            "full_name": res.full_name,
            "flat_number": res.flat_number,
        }
    else:
        res_dict = None
    created_at = p.created_at.isoformat() if hasattr(p.created_at, "isoformat") else p.created_at
    expires_at = p.expires_at.isoformat() if hasattr(p.expires_at, "isoformat") else p.expires_at
    return {
        "id": p.id,
        "visitor_name": p.visitor_name,
        "vehicle_number": p.vehicle_number,
        "purpose": p.purpose,
        "qr_token": p.qr_token,
        "status": p.status.value if hasattr(p.status, "value") else p.status,
        "created_at": created_at,
        "expires_at": expires_at,
        "qr_image_path": p.qr_image_path,
        "resident": res_dict,
    }


def _match_pass_for_plate(db: Session, detected_plate: str) -> Optional[VisitorPass]:
    clean_detected = normalize_plate_string(detected_plate)
    if not clean_detected:
        return None
    return _match_pass_supabase(clean_detected)


def _run_background_anpr_worker(raw_bytes: bytes):
    global _bg_anpr_running, _bg_anpr_last_run, latest_remote_frame
    try:
        # Fast-ALPR only (no slow CPU EasyOCR) for high-speed live stream
        inference_result = run_anpr_inference(image_bytes=raw_bytes, allow_slow_ocr=False)
        detected_plate = inference_result.get("plate", "")
        if detected_plate:
            db = SessionLocal()
            try:
                matching_pass = _match_pass_for_plate(db, detected_plate)
                pass_dict = _serialize_pass_dict(matching_pass)
            finally:
                db.close()

            pass_found = pass_dict is not None
            latest_remote_frame["consumed"] = False
            latest_remote_frame["detection"] = {
                "success": True,
                "detected_plate": detected_plate,
                "confidence": inference_result["confidence"],
                "processing_time_ms": inference_result["processing_time_ms"],
                "model_name": inference_result["model_name"],
                "plate_image_data": inference_result.get("preview_base64"),
                "pass_found": pass_found,
                "visitor_pass": pass_dict,
                "visitor_name": pass_dict["visitor_name"] if pass_dict else None,
                "flat_number": pass_dict["resident"]["flat_number"] if (pass_dict and pass_dict.get("resident")) else None,
                "pass_id": pass_dict["id"] if pass_dict else None,
            }
    except Exception as e:
        print(f"[Background ANPR Worker Error]: {e}")
    finally:
        with _bg_anpr_lock:
            _bg_anpr_last_run = time.time()
            _bg_anpr_running = False


def _trigger_background_anpr_if_ready(raw_bytes: bytes):
    global _bg_anpr_running
    now = time.time()
    with _bg_anpr_lock:
        if _bg_anpr_running or (now - _bg_anpr_last_run) < 0.7:
            return
        _bg_anpr_running = True
    threading.Thread(target=_run_background_anpr_worker, args=(raw_bytes,), daemon=True).start()


def _process_remote_snapshot_sync(bytes_payload: bytes):
    inference_result = run_anpr_inference(image_bytes=bytes_payload, allow_slow_ocr=True)
    detected_plate = inference_result.get("plate", "")
    matching_pass = _match_pass_supabase(normalize_plate_string(detected_plate)) if detected_plate else None
    pass_dict = _serialize_pass_dict(matching_pass)
    return inference_result, matching_pass, pass_dict


@router.post("/remote-frame")
async def upload_remote_phone_frame(
    file: Optional[UploadFile] = File(None),
    image_base64: Optional[str] = Form(None),
    device_info: Optional[str] = Form("Mobile Device"),
    stream_mode: Optional[str] = Form("snapshot"),
    run_anpr: bool = Form(True),
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user),
):
    """
    Receives camera frames wirelessly from the Android app or phone browser.
    - For live_stream with run_anpr=False: saves frame immediately (<5ms) for smooth ~8-12 FPS
      MJPEG video and schedules non-blocking Fast-ALPR inference in the background.
    - For single snapshots (run_anpr=True): runs full ANPR in worker threadpool without stalling
      health/status requests and returns detection.
    """
    global latest_remote_frame
    if current_user and current_user.role not in ("camera", "guard", "admin"):
        raise HTTPException(status_code=403, detail="Only camera, guard, or admin accounts can stream gate feeds.")

    raw_bytes = None
    if file:
        raw_bytes = await file.read(_MAX_UPLOAD_BYTES + 1)
        if len(raw_bytes) > _MAX_UPLOAD_BYTES:
            raise HTTPException(status_code=413, detail="Uploaded image exceeds 15 MB limit.")
    elif image_base64:
        clean_b64 = image_base64.split(",")[1] if "," in image_base64 else image_base64
        try:
            raw_bytes = base64.b64decode(clean_b64)
        except Exception:
            pass

    if not raw_bytes:
        raise HTTPException(status_code=400, detail="No valid image payload received from phone.")

    now_iso = datetime.utcnow().isoformat()
    with _frame_lock:
        latest_remote_frame["image_bytes"] = raw_bytes
        latest_remote_frame["timestamp"] = now_iso
        latest_remote_frame["last_heartbeat"] = now_iso
        latest_remote_frame["stream_state"] = "streaming" if stream_mode == "live_stream" else "connected"
        latest_remote_frame["stream_mode"] = stream_mode or "snapshot"
        latest_remote_frame["device_info"] = device_info or "Mobile Phone Camera"
        if current_user:
            latest_remote_frame["sender_username"] = current_user.username
            latest_remote_frame["sender_name"] = current_user.full_name
        latest_remote_frame["frame_id"] += 1

    # Wake up any active MJPEG stream listeners immediately
    with frame_condition:
        frame_condition.notify_all()

    # ── Fast-Path for Continuous Live Video Feed (~8-12 FPS) ──
    if stream_mode == "live_stream" and not run_anpr:
        latest_remote_frame["preview_base64"] = None  # Avoid expensive base64 encoding every 120ms; MJPEG serves raw bytes
        _trigger_background_anpr_if_ready(raw_bytes)
        cached = latest_remote_frame.get("detection") or {}
        return {
            "success": bool(cached.get("detected_plate")),
            "frame_id": latest_remote_frame["frame_id"],
            "timestamp": now_iso,
            "stream_state": latest_remote_frame["stream_state"],
            "detected_plate": cached.get("detected_plate") or "",
            "confidence": cached.get("confidence") or 0.0,
            "processing_time_ms": cached.get("processing_time_ms") or 0.0,
            "model_name": cached.get("model_name") or "ANPR Live",
            "engine_used": cached.get("engine_used") or "none",
            "pass_found": bool(cached.get("pass_found")),
            "visitor_name": cached.get("visitor_name"),
            "flat_number": cached.get("flat_number"),
            "pass_id": cached.get("pass_id"),
            "message": "Live frame ingested",
        }

    # ── Offloaded Snapshot Inference Path (Non-blocking event loop) ──
    b64_preview = f"data:image/jpeg;base64,{base64.b64encode(raw_bytes).decode('utf-8')}"
    latest_remote_frame["preview_base64"] = b64_preview
    latest_remote_frame["preview_frame_id"] = latest_remote_frame["frame_id"]

    inference_result, matching_pass, pass_dict = await run_in_threadpool(
        _process_remote_snapshot_sync, raw_bytes
    )
    detected_plate = inference_result.get("plate", "")
    engine_used = inference_result.get("engine_used", "none")
    pass_found = pass_dict is not None
    flat_num = pass_dict["resident"]["flat_number"] if (pass_dict and pass_dict.get("resident")) else None

    latest_remote_frame["consumed"] = False
    latest_remote_frame["detection"] = {
        "success": bool(detected_plate),
        "detected_plate": detected_plate,
        "confidence": inference_result["confidence"],
        "processing_time_ms": inference_result["processing_time_ms"],
        "model_name": inference_result["model_name"],
        "engine_used": engine_used,
        "plate_image_data": inference_result.get("preview_base64") or b64_preview,
        "pass_found": pass_found,
        "visitor_pass": pass_dict,
        "visitor_name": pass_dict["visitor_name"] if pass_dict else None,
        "flat_number": flat_num,
        "pass_id": pass_dict["id"] if pass_dict else None,
    }

    if detected_plate:
        message = (
            f"Plate {detected_plate} detected! Active Visitor Pass found (#{pass_dict['id']})."
            if pass_found
            else f"Plate {detected_plate} detected. Sent to laptop gate terminal."
        )
    else:
        message = inference_result.get("error_detail") or "No valid license plate recognized in this snapshot. Please frame the plate clearly."

    return {
        "success": bool(detected_plate),
        "frame_id": latest_remote_frame["frame_id"],
        "timestamp": latest_remote_frame["timestamp"],
        "stream_state": latest_remote_frame["stream_state"],
        "detected_plate": detected_plate,
        "confidence": inference_result["confidence"],
        "processing_time_ms": inference_result["processing_time_ms"],
        "model_name": inference_result["model_name"],
        "engine_used": engine_used,
        "pass_found": pass_found,
        "visitor_name": pass_dict["visitor_name"] if pass_dict else None,
        "flat_number": flat_num,
        "purpose": pass_dict["purpose"] if pass_dict else None,
        "pass_id": pass_dict["id"] if pass_dict else None,
        "message": message,
        "preview_base64": inference_result.get("preview_base64") or b64_preview,
    }


@router.get("/mjpeg-feed")
async def stream_remote_mjpeg(request: Request):
    """Async MJPEG stream endpoint with disconnect detection (does not pin sync worker threads)."""
    async def generate():
        last_sent_id = -1
        while True:
            if await request.is_disconnected():
                break
            with _frame_lock:
                frame_bytes = latest_remote_frame.get("image_bytes")
                curr_id = latest_remote_frame["frame_id"]
            if frame_bytes and curr_id != last_sent_id:
                last_sent_id = curr_id
                yield (
                    b"--frame\r\n"
                    b"Content-Type: image/jpeg\r\n"
                    + f"Content-Length: {len(frame_bytes)}\r\n\r\n".encode("ascii")
                    + frame_bytes
                    + b"\r\n"
                )
            else:
                await asyncio.sleep(0.08)

    return StreamingResponse(
        generate(),
        media_type="multipart/x-mixed-replace; boundary=frame",
        headers={"Cache-Control": "no-cache, no-store, must-revalidate"},
    )


@router.get("/remote-frame")
def get_latest_remote_frame_status(include_preview: bool = True, since_frame_id: int = 0):
    """Polling endpoint for laptop dashboard to inspect live camera status and latest detection."""
    with _frame_lock:
        raw_state = latest_remote_frame.get("stream_state") or "disconnected"
        last_hb = latest_remote_frame.get("last_heartbeat")
        frame_id = latest_remote_frame["frame_id"]
        img_bytes = latest_remote_frame.get("image_bytes")
        cached_preview = latest_remote_frame.get("preview_base64")
        cached_preview_id = latest_remote_frame.get("preview_frame_id")
    seconds_since = None
    effective_state = raw_state

    if last_hb:
        try:
            elapsed = (datetime.utcnow() - datetime.fromisoformat(last_hb)).total_seconds()
            seconds_since = round(elapsed, 1)
            if raw_state == "streaming":
                if elapsed > 12:
                    effective_state = "disconnected"
                elif elapsed > 4:
                    effective_state = "reconnecting"
            elif raw_state in ("connected", "paused") and elapsed > 45:
                effective_state = "disconnected"
        except Exception:
            pass
    elif raw_state != "disconnected":
        effective_state = "disconnected"

    preview = None
    should_send_preview = include_preview and img_bytes and not (since_frame_id > 0 and since_frame_id == frame_id)
    if should_send_preview:
        if cached_preview and cached_preview_id == frame_id:
            preview = cached_preview
        else:
            preview = f"data:image/jpeg;base64,{base64.b64encode(img_bytes).decode('utf-8')}"
            with _frame_lock:
                if latest_remote_frame["frame_id"] == frame_id:
                    latest_remote_frame["preview_base64"] = preview
                    latest_remote_frame["preview_frame_id"] = frame_id

    return {
        "has_frame": img_bytes is not None,
        "frame_id": frame_id,
        "timestamp": latest_remote_frame["timestamp"],
        "device_info": latest_remote_frame["device_info"],
        "consumed": latest_remote_frame["consumed"],
        "preview_base64": preview,
        "detection": latest_remote_frame.get("detection"),
        "stream_state": effective_state,
        "raw_stream_state": raw_state,
        "stream_mode": latest_remote_frame.get("stream_mode") or "snapshot",
        "sender_username": latest_remote_frame.get("sender_username"),
        "sender_name": latest_remote_frame.get("sender_name"),
        "seconds_since_last_seen": seconds_since,
    }


@router.post("/process-remote-frame", response_model=ANPRDetectResponse)
def process_latest_remote_frame(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role("guard", "admin")),
):
    """Processes the latest frame received from the phone camera through the ANPR model."""
    global latest_remote_frame
    if not latest_remote_frame["image_bytes"]:
        raise HTTPException(status_code=400, detail="No frame has been captured from phone camera yet.")

    latest_remote_frame["consumed"] = True

    # Check if we already cached the detection during upload
    cached = latest_remote_frame.get("detection")
    if cached and cached.get("detected_plate"):
        detected_plate = cached["detected_plate"]
        clean_detected = normalize_plate_string(detected_plate)

        matching_pass = _match_pass_supabase(clean_detected)

        pass_found = matching_pass is not None
        message = (
            f"Phone snapshot processed. Plate {detected_plate} detected. Active Visitor Pass found (#{matching_pass.id if matching_pass else ''})."
            if pass_found
            else f"Phone snapshot processed. Plate {detected_plate} detected. No active pre-approved pass found."
        )

        return ANPRDetectResponse(
            success=True,
            detected_plate=detected_plate,
            confidence=cached["confidence"],
            processing_time_ms=cached["processing_time_ms"],
            model_name=cached["model_name"],
            message=message,
            plate_image_data=cached.get("plate_image_data") or latest_remote_frame.get("preview_base64"),
            pass_found=pass_found,
            visitor_pass=matching_pass,
            engine_used=cached.get("engine_used", "none"),
        )

    # Otherwise run inference directly
    inference_result = run_anpr_inference(image_bytes=latest_remote_frame["image_bytes"])
    detected_plate = inference_result["plate"]
    clean_detected = normalize_plate_string(detected_plate)

    if not detected_plate:
        return ANPRDetectResponse(
            success=False,
            detected_plate="",
            confidence=0.0,
            processing_time_ms=inference_result["processing_time_ms"],
            model_name=inference_result["model_name"],
            message=inference_result.get("error_detail") or "No vehicle license plate detected in the phone photo. Please take a closer snapshot of the license plate.",
            plate_image_data=latest_remote_frame.get("preview_base64"),
            pass_found=False,
            visitor_pass=None,
            engine_used=inference_result.get("engine_used", "none"),
        )

    matching_pass = _match_pass_supabase(clean_detected)

    pass_found = matching_pass is not None
    message = (
        f"Phone frame processed. Plate {detected_plate} detected. Active Visitor Pass found (#{matching_pass.id if matching_pass else ''})."
        if pass_found
        else f"Phone frame processed. Plate {detected_plate} detected. No active pre-approved pass found."
    )

    return ANPRDetectResponse(
        success=True,
        detected_plate=detected_plate,
        confidence=inference_result["confidence"],
        processing_time_ms=inference_result["processing_time_ms"],
        model_name=inference_result["model_name"],
        message=message,
        plate_image_data=inference_result.get("preview_base64") or latest_remote_frame.get("preview_base64"),
        pass_found=pass_found,
        visitor_pass=matching_pass,
        engine_used=inference_result.get("engine_used", "none"),
    )


@router.post("/fetch-url-frame", response_model=ANPRDetectResponse)
def fetch_ip_stream_frame(
    stream_url: str = Form(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role("guard", "admin")),
):
    """
    Fetches image frame directly from an IP Webcam app or RTSP/HTTP snapshot stream
    running on the phone (e.g. http://192.168.1.5:8080/shot.jpg).
    """
    if not stream_url.startswith("http://") and not stream_url.startswith("https://"):
        stream_url = "http://" + stream_url

    try:
        req = urllib.request.Request(
            stream_url,
            headers={"User-Agent": "VVAS-ANPR-Terminal/2.0"}
        )
        with urllib.request.urlopen(req, timeout=6) as response:
            image_bytes = response.read(_MAX_UPLOAD_BYTES + 1)
            if len(image_bytes) > _MAX_UPLOAD_BYTES:
                raise HTTPException(status_code=413, detail="IP stream snapshot exceeds 15 MB limit.")
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Failed to fetch snapshot from Phone IP camera ({e}). Ensure phone is on same Wi-Fi.")

    inference_result = run_anpr_inference(image_bytes=image_bytes)
    detected_plate = inference_result["plate"]
    clean_detected = normalize_plate_string(detected_plate)

    if not detected_plate:
        return ANPRDetectResponse(
            success=False,
            detected_plate="",
            confidence=0.0,
            processing_time_ms=inference_result["processing_time_ms"],
            model_name=inference_result["model_name"],
            message=inference_result.get("error_detail") or "No vehicle license plate detected in the IP camera snapshot.",
            plate_image_data=inference_result.get("preview_base64"),
            pass_found=False,
            visitor_pass=None,
            engine_used=inference_result.get("engine_used", "none"),
        )

    matching_pass = _match_pass_supabase(clean_detected)

    pass_found = matching_pass is not None

    return ANPRDetectResponse(
        success=True,
        detected_plate=detected_plate,
        confidence=inference_result["confidence"],
        processing_time_ms=inference_result["processing_time_ms"],
        model_name=inference_result["model_name"],
        message=f"Phone IP stream frame processed: {detected_plate} detected.",
        plate_image_data=inference_result.get("preview_base64"),
        pass_found=pass_found,
        visitor_pass=matching_pass,
        engine_used=inference_result.get("engine_used", "none"),
    )


@router.get("/activity-records")
def get_anpr_activity_records(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role("guard", "admin")),
):
    """
    Returns recent vehicle access logs with full detail columns including
    Pass ID, Vehicle Plate, Visitor Name, Purpose of Visit, Host Resident, Flat Number.
    """
    try:
        logs = _supabase_rpc(
            "vvas_api_get_logs",
            {"p_from_date": None, "p_to_date": None, "p_all_time": True},
        )
        if isinstance(logs, list):
            records = []
            for log in logs[:50]:
                vp = log.get("visitor_pass") or {}
                res = vp.get("resident") or {}
                guard = log.get("guard") or {}
                owner_role = log.get("owner_role")
                action = log.get("action") or "entry"
                purpose = log.get("purpose") or vp.get("purpose") or (
                    f"Permanent Vehicle ({owner_role.capitalize()})" if owner_role
                    else "Pre-Registered RFID" if log.get("rfid_tag_id")
                    else "—"
                )
                records.append({
                    "log_id": log.get("id"),
                    "pass_id": log.get("visitor_pass_id"),
                    "permanent_vehicle_id": log.get("permanent_vehicle_id"),
                    "rfid_tag_id": log.get("rfid_tag_id"),
                    "owner_role": owner_role,
                    "access_method": log.get("access_method") or "qr",
                    "action": action,
                    "timestamp": log.get("timestamp"),
                    "vehicle_number": log.get("vehicle_number") or vp.get("vehicle_number") or "—",
                    "visitor_name": log.get("visitor_name") or vp.get("visitor_name") or "—",
                    "purpose": purpose,
                    "resident_name": res.get("full_name") or (
                        f"Permanent ({owner_role.capitalize()})" if owner_role else "—"
                    ),
                    "flat_number": res.get("flat_number") or (
                        owner_role.capitalize() if owner_role else "Gate"
                    ),
                    "guard_name": guard.get("full_name") or "Guard",
                    "status": vp.get("status") or ("in_campus" if action == "entry" else "exited"),
                })
            return records
    except Exception as supa_err:
        print(f"⚠️ Supabase activity-records lookup failed: {supa_err}")
    return []


@router.get("/sample-vehicles")
def get_sample_vehicles_for_testing(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role("guard", "admin")),
):
    """
    Returns registered vehicle plates (permanent Parent/Faculty + active Supabase passes) for ANPR testing.
    """
    sample_list = []
    seen = set()

    try:
        perm_vehicles = _supabase_rpc("vvas_list_permanent_vehicles", {"p_role": None})
        if isinstance(perm_vehicles, list):
            for pv in perm_vehicles:
                plate = pv.get("vehicle_number")
                if plate and plate not in seen and pv.get("is_valid"):
                    seen.add(plate)
                    sample_list.append({
                        "pass_id": None,
                        "permanent_vehicle_id": pv.get("id"),
                        "vehicle_number": plate,
                        "visitor_name": pv.get("owner_name") or "Owner",
                        "status": pv.get("last_status") or "outside",
                        "purpose": f"Permanent ({(pv.get('owner_role') or 'parent').capitalize()})",
                        "resident_name": pv.get("owner_name") or "Owner",
                        "flat_number": pv.get("student_or_dept") or pv.get("flat_number") or "Gate",
                    })
    except Exception as perm_err:
        print(f"⚠️ Supabase permanent vehicles lookup failed: {perm_err}")

    try:
        supa_passes = _supabase_rpc(
            "vvas_api_get_passes",
            {"p_user_id": 1, "p_role": "admin", "p_from_date": None, "p_to_date": None, "p_all_time": True},
        )
        if isinstance(supa_passes, list):
            for p in supa_passes[:15]:
                plate = p.get("vehicle_number")
                if plate and plate not in seen:
                    seen.add(plate)
                    res = p.get("resident") or {}
                    sample_list.append({
                        "pass_id": p.get("id"),
                        "vehicle_number": plate,
                        "visitor_name": p.get("visitor_name") or "Visitor",
                        "status": p.get("status") or "not_inside",
                        "purpose": p.get("purpose") or "Visit",
                        "resident_name": res.get("full_name") or "Host",
                        "flat_number": res.get("flat_number") or "Gate",
                    })
    except Exception as supa_err:
        print(f"⚠️ Supabase sample-vehicles lookup failed: {supa_err}")

    if len(sample_list) < 4:
        defaults = [
            {"vehicle_number": "MH14DX5842", "visitor_name": "Suresh Kumar", "purpose": "Guest Visit"},
            {"vehicle_number": "DL2CAY3188", "visitor_name": "Aarav Sharma", "purpose": "Meeting"},
            {"vehicle_number": "KA01AB1234", "visitor_name": "Priya Nair", "purpose": "Delivery"},
            {"vehicle_number": "MH12DE1433", "visitor_name": "Ramesh Kumar", "purpose": "Grocery & Parcel"},
        ]
        for d in defaults:
            if d["vehicle_number"] not in seen:
                sample_list.append({
                    "pass_id": None,
                    "vehicle_number": d["vehicle_number"],
                    "visitor_name": d["visitor_name"],
                    "status": "not_inside",
                    "purpose": d["purpose"],
                    "resident_name": "Parent Host",
                    "flat_number": "Gate",
                })

    return sample_list[:6]


# ------------------------------------------------------------------------------
# Ultrasonic Sensor Wake-Up & Gate Servo Command Queue (Pico Hardware Bridge)
# ------------------------------------------------------------------------------
_ultrasonic_state = {
    "active": False,
    "distance_cm": None,
    "triggered_at": 0.0,
    "bridge_seen_at": 0.0,
}

_gate_cmd_lock = threading.Lock()
_gate_cmd_seq = 0
_gate_commands = []


def _enqueue_gate_open(action: str = "entry", plate: str = "", source: str = "anpr") -> dict:
    global _gate_cmd_seq
    now = time.time()
    with _gate_cmd_lock:
        # Prune stale unconsumed commands older than 25s
        _gate_commands[:] = [c for c in _gate_commands if now - c["created_at"] <= 25.0]
        _gate_cmd_seq += 1
        cmd = {
            "id": _gate_cmd_seq,
            "type": "open_gate",
            "action": (action or "entry").lower(),
            "plate": (plate or "").strip().upper(),
            "source": source or "anpr",
            "created_at": now,
        }
        _gate_commands.append(cmd)
        return cmd


@router.post("/ultrasonic-trigger")
async def ultrasonic_trigger(payload: dict):
    """Receives range trigger or periodic heartbeat from Pico bridge."""
    import time as _time
    now = _time.time()
    is_heartbeat = bool(payload.get("heartbeat", False))
    trigger = bool(payload.get("trigger", False if is_heartbeat else True))
    distance_cm = payload.get("distance_cm")

    _ultrasonic_state["bridge_seen_at"] = now
    if trigger:
        _ultrasonic_state["active"] = True
        _ultrasonic_state["distance_cm"] = distance_cm
        _ultrasonic_state["triggered_at"] = now
    elif not is_heartbeat:
        _ultrasonic_state["active"] = False
        _ultrasonic_state["distance_cm"] = distance_cm

    return {
        "ok": True,
        "anpr_awake": bool(_ultrasonic_state["active"] and (now - (_ultrasonic_state["triggered_at"] or 0.0)) <= 10.0),
        "bridge_connected": True,
        "distance_cm": _ultrasonic_state["distance_cm"],
        "triggered_at": _ultrasonic_state["triggered_at"],
        "bridge_seen_at": _ultrasonic_state["bridge_seen_at"],
    }


@router.get("/ultrasonic-status")
async def ultrasonic_status():
    """Returns live Pico bridge heartbeat status and whether a vehicle is in ultrasonic range."""
    import time as _time
    now = _time.time()
    age = now - (_ultrasonic_state["triggered_at"] or 0.0)
    bridge_age = now - (_ultrasonic_state["bridge_seen_at"] or 0.0)
    is_awake = bool(_ultrasonic_state["active"] and age <= 10.0)
    bridge_connected = bool(_ultrasonic_state["bridge_seen_at"] and bridge_age <= 35.0)
    return {
        "anpr_awake": is_awake,
        "bridge_connected": bridge_connected,
        "distance_cm": _ultrasonic_state["distance_cm"],
        "seconds_ago": round(age, 2) if _ultrasonic_state["triggered_at"] else None,
        "bridge_seconds_ago": round(bridge_age, 2) if _ultrasonic_state["bridge_seen_at"] else None,
    }


@router.post("/gate-open")
async def queue_gate_open(payload: Optional[dict] = None):
    """Enqueues an open_gate servo command for the connected Pico USB bridge."""
    data = payload or {}
    cmd = _enqueue_gate_open(
        action=data.get("action") or "entry",
        plate=data.get("vehicle_number") or data.get("plate") or "",
        source=data.get("source") or "dashboard",
    )
    return {"ok": True, "queued": cmd}


@router.get("/gate-command")
async def pop_gate_command():
    """Called by Pico USB bridge to pop the next pending open_gate servo command."""
    now = time.time()
    with _gate_cmd_lock:
        _gate_commands[:] = [c for c in _gate_commands if now - c["created_at"] <= 25.0]
        if not _gate_commands:
            return {"has_command": False}
        cmd = _gate_commands.pop(0)
        return {"has_command": True, **cmd}
