"""
Mac USB Bridge for Raspberry Pi Pico (no Raspberry Pi 4 needed).
Connects Pico (/dev/tty.usbmodem*) directly to Supabase & local ANPR backend.

Install once: pip3 install pyserial requests
Run:          python3 mac_bridge.py
(Close Thonny before running so /dev/tty.usbmodem* is free.)
"""

import glob
import json
import sys
import time
import serial
import requests

BAUD = 115200
SUPABASE_URL = "https://dvwrtqhwzzwdgfanimnd.supabase.co"
SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImR2d3J0cWh3enp3ZGdmYW5pbW5kIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU2MDcxOTUsImV4cCI6MjExMTE4MzE5NX0.YESpcBuvs-sus1REZCF5VQJzLaYeQo9gl8-aDQvNWag"
ANPR_URL = "http://127.0.0.1:8000/api/anpr/ultrasonic-trigger"

H = {
    "apikey": SUPABASE_KEY,
    "Authorization": "Bearer " + SUPABASE_KEY,
    "Content-Type": "application/json",
}


def find_pico_port():
    ports = sorted(glob.glob("/dev/tty.usbmodem*") + glob.glob("/dev/ttyACM*"))
    if not ports:
        print("No Pico found on /dev/tty.usbmodem* — plug in Pico via USB and close Thonny.")
        sys.exit(1)
    return ports[0]


def rpc(name, body):
    try:
        r = requests.post(
            f"{SUPABASE_URL}/rest/v1/rpc/{name}",
            headers=H,
            data=json.dumps(body),
            timeout=8,
        )
        return r.json()
    except Exception as e:
        print("Supabase RPC error:", e)
        return {}


port = find_pico_port()
ser = serial.Serial(port, BAUD, timeout=0.2)
print("Mac Bridge running on", port)
last_ultra = 0

while True:
    line = ser.readline().decode(errors="ignore").strip()
    if line.startswith("UID|"):
        uid = line.split("|", 1)[1].strip()
        res = rpc("vvas_verify_rfid", {"p_tag_uid": uid})
        if isinstance(res, dict) and res.get("granted"):
            action = res.get("action", "entry")
            print(f"APPROVED ({action.upper()}) | UID: {uid} | Logged to Supabase & Dashboard -> Opening servo 5s")
            ser.write(f"OPEN|{action}\n".encode())
        else:
            print(f"User is NOT REGISTERED | UID: {uid}")
    elif line.startswith("ULTRA|"):
        if time.time() - last_ultra >= 2.0:
            last_ultra = time.time()
            try:
                dist = float(line.split("|", 1)[1])
                print(f"[ultra] {dist:.2f} cm -> Waking ANPR")
                requests.post(ANPR_URL, json={"distance_cm": dist, "trigger": True}, timeout=2)
            except Exception as e:
                print("ANPR note:", e)
    elif line:
        print("[pico]", line)
