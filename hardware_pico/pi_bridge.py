"""
Runs on the Raspberry Pi 4 with the Pico plugged in by USB (/dev/ttyACM0).
Handles:
  1. RFID tap verification (UID|<uid> -> Supabase vvas_verify_rfid -> OPEN/DENY for RFID servo)
  2. RFID Read/Write jobs from Admin Console (vvas_poll_pending_rfid_job -> JOB|read/write -> JOBRES)
  3. Ultrasonic sensor trigger (ULTRA|<cm> or Distance: <cm> -> ANPR backend)

Run on Pi 4:  python3 pi_bridge.py
"""

import json
import re
import time
import serial
import requests

PORT = "/dev/ttyACM0"
BAUD = 115200

SUPABASE_URL = "https://dvwrtqhwzzwdgfanimnd.supabase.co"
SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImR2d3J0cWh3enp3ZGdmYW5pbW5kIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU2MDcxOTUsImV4cCI6MjExMTE4MzE5NX0.YESpcBuvs-sus1REZCF5VQJzLaYeQo9gl8-aDQvNWag"

# Replace <YOUR_MAC_IP> with your Mac's Wi-Fi IP (run `ipconfig getifaddr en0` on Mac)
ANPR_URL = "http://10.254.220.166:8000/api/anpr/ultrasonic-trigger"

H = {
    "apikey": SUPABASE_KEY,
    "Authorization": "Bearer " + SUPABASE_KEY,
    "Content-Type": "application/json",
}


def rpc(name, body):
    try:
        r = requests.post(
            SUPABASE_URL + "/rest/v1/rpc/" + name,
            headers=H,
            data=json.dumps(body),
            timeout=8,
        )
        return r.json()
    except Exception as e:
        print("RPC error", name, e)
        return {}


ser = serial.Serial(PORT, BAUD, timeout=0.2)


def send(s):
    ser.write((s + "\n").encode())


def readline():
    return ser.readline().decode(errors="ignore").strip()


last_poll = 0
last_ultra = 0
print("Bridge running on", PORT)

while True:
    line = readline()
    if line.startswith("UID|"):
        uid = line.split("|")[1]
        res = rpc("vvas_verify_rfid", {"p_tag_uid": uid})
        if not isinstance(res, dict):
            res = {}
        print("Tag", uid, "->", res)
        if res.get("granted") and res.get("open_servo"):
            send("OPEN|" + res.get("action", "entry"))
        else:
            send("DENY")
    elif line.startswith("ULTRA|") or ("VEHICLE IN RANGE" in line):
        if time.time() - last_ultra >= 2.0:
            last_ultra = time.time()
            try:
                if line.startswith("ULTRA|"):
                    dist = float(line.split("|")[1])
                else:
                    m = re.search(r"Distance:\s*([0-9.]+)", line)
                    dist = float(m.group(1)) if m else 10.0
                print("[ultra]", dist, "cm -> ANPR")
                requests.post(
                    ANPR_URL,
                    json={"distance_cm": dist, "trigger": True},
                    timeout=3,
                )
            except Exception as e:
                print("ANPR note:", e)
    elif line:
        print("[pico]", line)

    if time.time() - last_poll > 2:
        last_poll = time.time()
        job = rpc("vvas_poll_pending_rfid_job", {})
        if isinstance(job, dict) and job.get("has_job"):
            cmd = job.get("command", "read")
            blk = job.get("block_addr", 4)
            msg = "JOB|%s|%s" % (cmd, blk)
            if cmd == "write":
                msg += "|" + str(job.get("payload_text", ""))
            send(msg)
            deadline = time.time() + 20
            while time.time() < deadline:
                l = readline()
                if l.startswith("JOBRES|"):
                    _, ok, uid, data = (l.split("|", 3) + ["", "", ""])[:4]
                    rpc(
                        "vvas_complete_rfid_job",
                        {
                            "p_job_id": job["id"],
                            "p_success": ok == "1",
                            "p_uid": uid,
                            "p_data": data,
                            "p_message": (cmd + " done")
                            if ok == "1"
                            else (data or "failed"),
                        },
                    )
                    break
