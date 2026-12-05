"""
RFID Access Controller for Raspberry Pi Pico W.
Verifies scanned RFID tag UIDs directly against Supabase `vvas_verify_rfid` RPC,
grants access by opening Servo 1, and blocks unregistered or revoked tags.
"""

import json
import time
from machine import Pin
import urequests

import config
from rfid_reader_writer import RFIDReaderWriter
from servo_control import GateServo


class RFIDAccessController:
    def __init__(self, rfid: RFIDReaderWriter, servo: GateServo):
        self.rfid = rfid
        self.servo = servo
        self.led_green = Pin(config.LED_GREEN_PIN, Pin.OUT)
        self.led_red = Pin(config.LED_RED_PIN, Pin.OUT)
        self.buzzer = Pin(config.BUZZER_PIN, Pin.OUT)
        self.led_green.low()
        self.led_red.low()
        self.buzzer.low()
        self._last_uid = None
        self._last_scan_ms = 0

    def _beep(self, times: int = 1, duration_ms: int = 120):
        for _ in range(times):
            self.buzzer.high()
            time.sleep_ms(duration_ms)
            self.buzzer.low()
            time.sleep_ms(80)

    def verify_tag_with_supabase(self, tag_uid: str) -> dict:
        url = f"{config.SUPABASE_URL}/rest/v1/rpc/vvas_verify_rfid"
        headers = {
            "apikey": config.SUPABASE_ANON_KEY,
            "Authorization": f"Bearer {config.SUPABASE_ANON_KEY}",
            "Content-Type": "application/json",
        }
        payload = json.dumps({"p_tag_uid": tag_uid})
        try:
            resp = urequests.post(url, headers=headers, data=payload)
            data = resp.json()
            resp.close()
            return data
        except Exception as e:
            print("[RFID] Supabase request error:", e)
            return {"granted": False, "open_servo": False, "message": "Network error"}

    def check_and_process(self):
        uid = self.rfid.read_uid()
        if not uid:
            return None

        now = time.ticks_ms()
        if uid == self._last_uid and time.ticks_diff(now, self._last_scan_ms) < config.RFID_SCAN_COOLDOWN_MS:
            return None

        self._last_uid = uid
        self._last_scan_ms = now
        print(f"[RFID] Tag scanned: {uid} -> Verifying with Supabase...")

        result = self.verify_tag_with_supabase(uid)
        granted = bool(result.get("granted", False))
        open_servo = bool(result.get("open_servo", False))
        message = result.get("message", "")
        print(f"[RFID] Result: granted={granted} | {message}")

        if granted and open_servo:
            self.led_green.high()
            self._beep(1, 120)
            self.servo.open_and_auto_close(config.GATE_OPEN_HOLD_SEC)
            self.led_green.low()
        else:
            self.led_red.high()
            self._beep(3, 150)
            time.sleep_ms(800)
            self.led_red.low()

        return result
