import json
import re
import sys
from pathlib import Path

import requests
import serial


PROJECT = (
    Path.home()
    / "Downloads"
    / "STUDIES CLG"
    / "sem 5"
    / "23CCE381 - Open Lab I"
    / "visitor-vehicle-access-system"
)

CONFIG = PROJECT / "frontend" / "src" / "supabaseConfig.js"


def load_config():
    text = CONFIG.read_text(encoding="utf-8")

    url_match = re.search(
        r'SUPABASE_URL\s*=\s*["\']([^"\']+)["\']',
        text
    )

    key_match = re.search(
        r'SUPABASE_ANON_KEY\s*=\s*["\']([^"\']+)["\']',
        text
    )

    if not url_match or not key_match:
        raise RuntimeError(
            "Could not find the Supabase URL and anon key in: "
            + str(CONFIG)
        )

    return url_match.group(1), key_match.group(1)


def call_rpc(url, headers, name, payload):
    response = requests.post(
        url + "/rest/v1/rpc/" + name,
        headers=headers,
        json=payload,
        timeout=(3, 6)
    )
    if not response.ok:
        print("Supabase error details:", response.text, flush=True)
    response.raise_for_status()
    return response.json()


def lookup_vehicle(url, headers, uid):
    try:
        tags = call_rpc(url, headers, "vvas_list_rfid_tags", {})

        if not isinstance(tags, list):
            print(
                "Vehicle lookup: unexpected registry response.",
                flush=True
            )
            return None

        for tag in tags:
            if not isinstance(tag, dict):
                continue

            saved_uid = str(tag.get("tag_uid", "")).strip().upper()

            if saved_uid == uid:
                return tag.get("vehicle_number") or None

    except Exception as error:
        print("Vehicle lookup failed:", error, flush=True)

    return None


def main():
    if len(sys.argv) != 2:
        print("Usage: python3 rfid_bridge.py /dev/cu.usbmodemXXXX")
        return

    url, key = load_config()

    headers = {
        "apikey": key,
        "Authorization": "Bearer " + key,
        "Content-Type": "application/json"
    }

    port = sys.argv[1]

    with serial.Serial(port, 115200, timeout=1) as pico:
        print("Connected to Pico:", port, flush=True)
        print("Tap an RFID card. Press Ctrl+C to stop.", flush=True)

        while True:
            raw = pico.readline()

            try:
                message = json.loads(raw.decode("utf-8").strip())
            except (ValueError, UnicodeError):
                continue

            if not isinstance(message, dict):
                continue

            kind = message.get("type")

            if kind == "ready":
                print("Pico RFID program is ready.", flush=True)
                continue

            if kind == "vehicle_detected":
                print("Vehicle detected at {} cm — Activating ANPR (message only)".format(message.get("distance_cm")), flush=True)
                continue

                print(
                    "Pico gate command:",
                    message.get("status"),
                    "| UID:",
                    message.get("uid"),
                    flush=True
                )
                continue

            if kind == "timeout":
                print(
                    "Pico timed out waiting for verification.",
                    "Gate stays closed.",
                    flush=True
                )
                continue

            if kind != "scan":
                continue

            uid = str(message.get("uid", "")).strip().upper()
            scan_id = message.get("id")

            print("\nScanned UID:", uid, flush=True)

            allow = False
            result = {}

            try:
                result = call_rpc(
                    url,
                    headers,
                    "vvas_verify_rfid",
                    {
                        "p_tag_uid": uid,
                    }
                )

                if not isinstance(result, dict):
                    raise ValueError(
                        "Unexpected verification response: " + repr(result)
                    )

                allow = (
                    result.get("granted") is True
                    and result.get("open_servo") is True
                )

                if allow:
                    action = result.get("action", "entry")
                    print(
                        f"Registered user — {action} approved.",
                        flush=True
                    )
                    print(
                        "Database action:",
                        action,
                        flush=True
                    )
                else:
                    print("Access denied. UID:", uid, flush=True)
                    print(
                        "Reason:",
                        result.get(
                            "message",
                            "Not registered, revoked, or not authorized"
                        ),
                        flush=True
                    )

            except Exception as error:
                print("Database verification failed:", error, flush=True)
                print("Gate remains closed.", flush=True)

            # Send the decision before looking up the vehicle number.
            reply = {
                "id": scan_id,
                "allow": allow
            }

            pico.write((json.dumps(reply) + "\n").encode("utf-8"))
            pico.flush()

            if allow:
                vehicle = result.get("vehicle_number")

                if not vehicle:
                    vehicle = lookup_vehicle(url, headers, uid)

                if vehicle:
                    print("Vehicle number:", vehicle, flush=True)
                else:
                    print(
                        "Vehicle number was not returned by the registry.",
                        flush=True
                    )


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\nBridge stopped.")