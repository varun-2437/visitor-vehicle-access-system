#!/usr/bin/env python3
"""
VVAS Raspberry Pi Pico USB Bridge (RFID Tampered-Plate Fallback + Ultrasonic ANPR Trigger + ANPR/QR Gate Servo).

Usage:
  python3 rfid_ultrasonic_bridge.py                      # Auto-detect Pico serial port, use Railway backend
  python3 rfid_ultrasonic_bridge.py /dev/cu.usbmodem1101 # Explicit serial port
  python3 rfid_ultrasonic_bridge.py --local              # Point to local http://127.0.0.1:8000 backend
  python3 rfid_ultrasonic_bridge.py --self-test          # Test Supabase + Railway bridge endpoints without USB Pico
"""

import argparse
import glob
import json
import os
import queue
import re
import sys
import threading
import time
from pathlib import Path

import requests

try:
    import serial
except ImportError:
    serial = None


DEFAULT_BACKEND_URL = "https://visitor-vehicle-access-system-production.up.railway.app"
REPO_ROOT = Path(__file__).resolve().parent.parent
CONFIG_PATH = REPO_ROOT / "frontend" / "src" / "supabaseConfig.js"


def load_config():
    """Load Supabase URL and anon key from frontend/src/supabaseConfig.js."""
    text = CONFIG_PATH.read_text(encoding="utf-8")
    url_match = re.search(r'SUPABASE_URL\s*=\s*["\']([^"\']+)["\']', text)
    key_match = re.search(r'SUPABASE_ANON_KEY\s*=\s*["\']([^"\']+)["\']', text)
    if not url_match or not key_match:
        raise RuntimeError(f"Could not find Supabase credentials in: {CONFIG_PATH}")
    return url_match.group(1), key_match.group(1)


def find_pico_port():
    """Auto-detect the Raspberry Pi Pico USB serial port on macOS or Linux."""
    candidates = (
        sorted(glob.glob("/dev/cu.usbmodem*"))
        + sorted(glob.glob("/dev/tty.usbmodem*"))
        + sorted(glob.glob("/dev/ttyACM*"))
    )
    return candidates[0] if candidates else None


_HTTP_SESSION = requests.Session()
_RFID_CACHE = {"ts": 0.0, "uid_to_plate": {}}
_RFID_CACHE_TTL = 30.0


def call_rpc(url, headers, name, payload):
    """Execute a Supabase PostgREST RPC and return parsed JSON."""
    response = _HTTP_SESSION.post(
        f"{url}/rest/v1/rpc/{name}",
        headers=headers,
        json=payload,
        timeout=(3, 6),
    )
    if not response.ok:
        print("Supabase error details:", response.text, flush=True)
    response.raise_for_status()
    return response.json()


def lookup_vehicle(url, headers, uid):
    """Return the plate registered for a given RFID UID (30s in-memory TTL cache)."""
    now = time.time()
    cached = _RFID_CACHE["uid_to_plate"]
    if uid in cached and (now - _RFID_CACHE["ts"]) < _RFID_CACHE_TTL:
        return cached[uid]
    try:
        tags = call_rpc(url, headers, "vvas_list_rfid_tags", {})
        if not isinstance(tags, list):
            return cached.get(uid)
        mapping = {}
        for tag in tags:
            if not isinstance(tag, dict):
                continue
            saved_uid = str(tag.get("tag_uid", "")).strip().upper()
            if saved_uid:
                mapping[saved_uid] = tag.get("vehicle_number") or None
        _RFID_CACHE["uid_to_plate"] = mapping
        _RFID_CACHE["ts"] = now
        return mapping.get(uid)
    except Exception as error:
        print("Vehicle lookup failed:", error, flush=True)
    return cached.get(uid)


def post_ultrasonic(backend_url, trigger, distance_cm=None, heartbeat=False):
    """Notify the VVAS backend of Pico heartbeat or vehicle ultrasonic presence."""
    payload = {"trigger": bool(trigger), "heartbeat": bool(heartbeat)}
    if distance_cm is not None:
        payload["distance_cm"] = distance_cm
    try:
        r = _HTTP_SESSION.post(
            f"{backend_url.rstrip('/')}/api/anpr/ultrasonic-trigger",
            json=payload,
            timeout=(2, 4),
        )
        return r.ok
    except Exception:
        return False


def run_self_test(backend_url, url, headers):
    """Verify Supabase RPCs and Railway hardware bridge endpoints live without USB Pico."""
    print(f"=== VVAS Pico Bridge Self-Test ===", flush=True)
    print(f"Config loaded: {CONFIG_PATH} -> {url}", flush=True)
    print(f"Target backend: {backend_url}", flush=True)

    hb_ok = post_ultrasonic(backend_url, trigger=False, heartbeat=True)
    print(f"1. Heartbeat POST /api/anpr/ultrasonic-trigger: {'OK' if hb_ok else 'FAILED'}", flush=True)

    trig_ok = post_ultrasonic(backend_url, trigger=True, distance_cm=14.2, heartbeat=True)
    print(f"2. Vehicle wake POST /api/anpr/ultrasonic-trigger: {'OK' if trig_ok else 'FAILED'}", flush=True)

    st = _HTTP_SESSION.get(f"{backend_url.rstrip('/')}/api/anpr/ultrasonic-status", timeout=(3, 5)).json()
    print(f"3. GET /api/anpr/ultrasonic-status: {json.dumps(st)}", flush=True)

    # Clear active vehicle flag after trigger check
    post_ultrasonic(backend_url, trigger=False, distance_cm=45.0, heartbeat=False)

    g_pop = requests.get(f"{backend_url.rstrip('/')}/api/anpr/gate-command", timeout=(3, 5)).json()
    print(f"4. GET /api/anpr/gate-command: {json.dumps(g_pop)}", flush=True)

    pending_job = call_rpc(url, headers, "vvas_poll_pending_rfid_job", {})
    print(f"5. RPC vvas_poll_pending_rfid_job: {json.dumps(pending_job)}", flush=True)

    tags = call_rpc(url, headers, "vvas_list_rfid_tags", {})
    print(f"6. RPC vvas_list_rfid_tags: {len(tags) if isinstance(tags, list) else 0} tag(s) configured", flush=True)
    return hb_ok and trig_ok


def main():
    parser = argparse.ArgumentParser(description="VVAS Raspberry Pi Pico USB Bridge")
    parser.add_argument("port", nargs="?", help="Serial port (auto-detected if omitted)")
    parser.add_argument(
        "--backend",
        default=os.getenv("VVAS_BACKEND_URL", DEFAULT_BACKEND_URL),
        help="VVAS FastAPI backend URL",
    )
    parser.add_argument("--local", action="store_true", help="Use http://127.0.0.1:8000 backend")
    parser.add_argument("--self-test", action="store_true", help="Verify backend + Supabase links and exit")
    args = parser.parse_args()

    backend_url = "http://127.0.0.1:8000" if args.local else args.backend.rstrip("/")
    url, key = load_config()
    headers = {
        "apikey": key,
        "Authorization": f"Bearer {key}",
        "Content-Type": "application/json",
    }

    if args.self_test:
        ok = run_self_test(backend_url, url, headers)
        sys.exit(0 if ok else 1)

    if serial is None:
        print("Missing pyserial. Install with: pip3 install pyserial requests", flush=True)
        sys.exit(1)

    port = args.port or find_pico_port()
    if not port:
        print(
            "No Pico found on /dev/cu.usbmodem* — plug in the Pico over USB, close Thonny, and retry.",
            flush=True,
        )
        sys.exit(1)

    outbound_queue = queue.Queue()
    stop_event = threading.Event()
    job_lock = threading.Lock()
    cached_job = {"has_job": False}

    def backend_worker():
        """Poll gate-open commands (1s), RFID admin jobs (2s), and send heartbeats (15s)."""
        last_hb = 0.0
        last_job_poll = 0.0
        while not stop_event.is_set():
            now = time.time()
            if now - last_hb >= 15.0:
                ok = post_ultrasonic(backend_url, trigger=False, heartbeat=True)
                last_hb = now
                if not ok:
                    print("[bridge] Heartbeat unreachable — retrying silently", flush=True)

            # Poll ANPR / QR gate-open queue from Railway backend
            try:
                r = requests.get(f"{backend_url}/api/anpr/gate-command", timeout=(2, 3))
                if r.ok:
                    cmd = r.json()
                    if isinstance(cmd, dict) and cmd.get("has_command"):
                        outbound_queue.put({
                            "type": "open_gate",
                            "action": cmd.get("action", "entry"),
                            "plate": cmd.get("plate", ""),
                            "source": cmd.get("source", "anpr"),
                        })
                        print(
                            f"\n[ANPR/QR Gate Open] {cmd.get('action', 'entry').upper()}"
                            f" | Plate: {cmd.get('plate') or '—'} | Source: {cmd.get('source', 'anpr')}",
                            flush=True,
                        )
            except Exception:
                pass

            # Poll pending Admin "Read Card via Pico" job every 2s without slowing gate taps
            if now - last_job_poll >= 2.0:
                last_job_poll = now
                try:
                    j = call_rpc(url, headers, "vvas_poll_pending_rfid_job", {})
                    if isinstance(j, dict):
                        with job_lock:
                            cached_job.clear()
                            cached_job.update(j)
                except Exception:
                    pass

            stop_event.wait(0.8)

    worker = threading.Thread(target=backend_worker, daemon=True)
    worker.start()

    try:
        with serial.Serial(port, 115200, timeout=0.2) as pico:
            print(f"Connected to Pico: {port}", flush=True)
            print(f"Backend: {backend_url}", flush=True)
            print("Ultrasonic ANPR wake + ANPR/QR servo + RFID tampered-plate fallback active. Ctrl+C to stop.", flush=True)

            while True:
                # Forward queued ANPR / QR gate commands to Pico immediately
                while not outbound_queue.empty():
                    cmd = outbound_queue.get_nowait()
                    pico.write((json.dumps(cmd) + "\n").encode("utf-8"))
                    pico.flush()

                raw = pico.readline()
                if not raw:
                    continue

                try:
                    message = json.loads(raw.decode("utf-8").strip())
                except (ValueError, UnicodeError):
                    continue

                if not isinstance(message, dict):
                    continue

                kind = message.get("type")

                if kind == "ready":
                    print("Pico firmware ready (GPIO 14/15 Ultrasonic, 16-20 RC522, 6 Servo).", flush=True)
                    post_ultrasonic(backend_url, trigger=False, heartbeat=True)
                    continue

                if kind == "vehicle_detected":
                    dist = message.get("distance_cm")
                    is_rep = bool(message.get("repeat"))
                    threading.Thread(
                        target=post_ultrasonic,
                        args=(backend_url, True, dist, True),
                        daemon=True,
                    ).start()
                    if not is_rep:
                        print(f"[Ultrasonic] Vehicle at {dist} cm -> Waking ANPR on {backend_url}", flush=True)
                    continue

                if kind == "vehicle_cleared":
                    dist = message.get("distance_cm")
                    threading.Thread(
                        target=post_ultrasonic,
                        args=(backend_url, False, dist, False),
                        daemon=True,
                    ).start()
                    print(f"[Ultrasonic] Vehicle cleared ({dist} cm).", flush=True)
                    continue

                if kind == "gate":
                    print(
                        "Pico gate:",
                        message.get("status"),
                        "| Source:",
                        message.get("source") or "rfid",
                        "| ID/Plate:",
                        message.get("plate") or message.get("uid") or "—",
                        flush=True,
                    )
                    continue

                if kind == "rfid_job_done":
                    print("Completed Admin RFID Read job for UID:", message.get("uid"), flush=True)
                    continue

                if kind == "timeout":
                    print("Pico timed out waiting for verification. Gate stays closed.", flush=True)
                    continue

                if kind != "scan":
                    continue

                uid = str(message.get("uid", "")).strip().upper()
                scan_id = message.get("id")
                scan_t0 = time.perf_counter()
                print(f"\n[RFID Tap] UID: {uid}", flush=True)

                # If an Admin RFID Registry "Read Card via Pico" job is waiting, fulfill it without opening barrier
                with job_lock:
                    active_job = dict(cached_job)
                if active_job.get("has_job") and active_job.get("command") == "read":
                    try:
                        call_rpc(
                            url,
                            headers,
                            "vvas_complete_rfid_job",
                            {
                                "p_job_id": active_job["id"],
                                "p_success": True,
                                "p_uid": uid,
                                "p_data": "",
                                "p_message": f"Read UID {uid} via Pico RC522",
                            },
                        )
                        with job_lock:
                            cached_job.clear()
                            cached_job["has_job"] = False
                        pico.write((json.dumps({"id": scan_id, "allow": False, "job_completed": True}) + "\n").encode("utf-8"))
                        pico.flush()
                        print(f"Fulfilled Admin RFID read job #{active_job['id']} with UID {uid}.", flush=True)
                        continue
                    except Exception as job_err:
                        print("Failed completing RFID read job:", job_err, flush=True)

                # Otherwise treat tap as Tampered/Unreadable Plate RFID Fallback verification
                allow = False
                result = {}
                try:
                    result = call_rpc(url, headers, "vvas_verify_rfid", {"p_tag_uid": uid})
                    if not isinstance(result, dict):
                        raise ValueError("Unexpected verification response: " + repr(result))
                    allow = result.get("granted") is True and result.get("open_servo") is True
                    elapsed_ms = round((time.perf_counter() - scan_t0) * 1000, 1)
                    if allow:
                        action = result.get("action", "entry")
                        print(
                            f"RFID Fallback APPROVED (Tampered/Unreadable Plate Backup) — {action.upper()} in {elapsed_ms} ms",
                            flush=True,
                        )
                    else:
                        print(
                            f"RFID Access Denied ({elapsed_ms} ms) | UID: {uid} | Reason: {result.get('message', 'Unregistered or revoked')}",
                            flush=True,
                        )
                except Exception as error:
                    print("Database verification failed:", error, "\nGate remains closed.", flush=True)

                pico.write((json.dumps({"id": scan_id, "allow": allow}) + "\n").encode("utf-8"))
                pico.flush()

                if allow:
                    vehicle = result.get("vehicle_number") or lookup_vehicle(url, headers, uid)
                    print("Vehicle number:", vehicle or "Not registered", flush=True)
    finally:
        stop_event.set()


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\nBridge stopped.")
