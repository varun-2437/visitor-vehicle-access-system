"""
RFID Access Controller for Raspberry Pi Pico W (Lab Pinout).
1) Tap-to-Enter / Tap-to-Exit: Verifies scanned RFID tag UIDs directly against
   Supabase `vvas_verify_rfid` RPC, opens Entry/Exit Servo if active, blocks if revoked.
2) Remote Admin Read/Write/Rewrite Jobs: Polls `vvas_poll_pending_rfid_job` so the
   Web/Android Admin Panel can read or write/rewrite Block 4 data on physical tags.
"""

import json
import time
from machine import Pin
import urequests

import config
from rfid_reader_writer import RFIDReaderWriter
from servo_control import GateServo


class RFIDAccessController:
    def __init__(self, rfid: RFIDReaderWriter, entry_servo: GateServo, exit_servo: GateServo = None):
        self.rfid = rfid
        self.entry_servo = entry_servo
        self.exit_servo = exit_servo or entry_servo
        # Use onboard Pico W LED so GP18-GP20 remain free for SPI0 RC522
        try:
            self.status_led = Pin("LED", Pin.OUT)
        except Exception:
            self.status_led = Pin(25, Pin.OUT)
        self.status_led.low()
        self._last_uid = None
        self._last_scan_ms = 0
        self._last_job_poll_ms = 0

    def _blink(self, times: int = 1, on_ms: int = 120):
        for _ in range(times):
            self.status_led.high()
            time.sleep_ms(on_ms)
            self.status_led.low()
            time.sleep_ms(80)

    def _rpc(self, name: str, body: dict) -> dict:
        url = f"{config.SUPABASE_URL}/rest/v1/rpc/{name}"
        headers = {
            "apikey": config.SUPABASE_ANON_KEY,
            "Authorization": f"Bearer {config.SUPABASE_ANON_KEY}",
            "Content-Type": "application/json",
        }
        try:
            resp = urequests.post(url, headers=headers, data=json.dumps(body))
            data = resp.json()
            resp.close()
            return data
        except Exception as e:
            print(f"[RFID] Supabase RPC {name} error:", e)
            return {}

    def verify_tag_with_supabase(self, tag_uid: str) -> dict:
        res = self._rpc("vvas_verify_rfid", {"p_tag_uid": tag_uid})
        if not res:
            return {"granted": False, "open_servo": False, "message": "Network error"}
        return res

    def process_pending_hardware_job(self):
        """Polls Supabase every 2s for Admin Read / Write / Rewrite commands."""
        now = time.ticks_ms()
        if time.ticks_diff(now, self._last_job_poll_ms) < 2000:
            return
        self._last_job_poll_ms = now

        job = self._rpc("vvas_poll_pending_rfid_job", {})
        if not job.get("has_job"):
            return

        job_id = job["id"]
        cmd = job.get("command", "read")
        payload_text = job.get("payload_text", "")
        block_addr = int(job.get("block_addr", 4))
        print(f"[RFID JOB #{job_id}] {cmd.upper()} requested! Hold RFID tag near reader (15s)...")
        self._blink(2, 80)

        deadline = time.ticks_add(time.ticks_ms(), 15000)
        uid = None
        while time.ticks_diff(deadline, time.ticks_ms()) > 0:
            uid = self.rfid.read_uid()
            if uid:
                break
            time.sleep_ms(100)

        if not uid:
            self._rpc("vvas_complete_rfid_job", {
                "p_job_id": job_id,
                "p_success": False,
                "p_message": "Timed out waiting for tag tap on Pico RC522",
            })
            self._blink(3, 150)
            return

        if cmd == "write":
            ok = self.rfid.write_block(payload_text, block_addr=block_addr)
            verify_data = self.rfid.read_block(block_addr=block_addr) if ok else None
            self._rpc("vvas_complete_rfid_job", {
                "p_job_id": job_id,
                "p_success": ok,
                "p_uid": uid,
                "p_data": verify_data or payload_text,
                "p_message": f"Wrote '{payload_text}' to Block {block_addr}" if ok else "Block write failed",
            })
        else:
            data = self.rfid.read_block(block_addr=block_addr) or ""
            self._rpc("vvas_complete_rfid_job", {
                "p_job_id": job_id,
                "p_success": True,
                "p_uid": uid,
                "p_data": data,
                "p_message": f"Read UID {uid}" + (f" (Block {block_addr}: '{data}')" if data else ""),
            })

        self._blink(1, 200)
        self._last_uid = uid
        self._last_scan_ms = time.ticks_ms()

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
        action = result.get("action", "entry")
        message = result.get("message", "")
        print(f"[RFID] Result: granted={granted} | action={action} | {message}")

        if granted and open_servo:
            self.status_led.high()
            target_servo = self.exit_servo if action == "exit" else self.entry_servo
            target_servo.open_and_auto_close(config.GATE_OPEN_HOLD_SEC)
            self.status_led.low()
        else:
            self._blink(3, 150)

        return result
