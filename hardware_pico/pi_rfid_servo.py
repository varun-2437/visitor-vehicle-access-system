"""
Simple Raspberry Pi 4 RFID + Servo script (run directly in Thonny).
- RC522 wired to Pi 4 SPI0 (Pin 1=3.3V, Pin 6=GND, Pin 19=MOSI, Pin 21=MISO, Pin 22=RST, Pin 23=SCK, Pin 24=SDA)
- Servo signal wired to GPIO 18 (Physical Pin 12)
"""

import time
import requests
import RPi.GPIO as GPIO
from mfrc522 import SimpleMFRC522

SERVO_PIN = 18  # Physical Pin 12 (GPIO 18)

SUPABASE_URL = "https://dvwrtqhwzzwdgfanimnd.supabase.co/rest/v1/rpc/vvas_verify_rfid"
SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImR2d3J0cWh3enp3ZGdmYW5pbW5kIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU2MDcxOTUsImV4cCI6MjExMTE4MzE5NX0.YESpcBuvs-sus1REZCF5VQJzLaYeQo9gl8-aDQvNWag"
HEADERS = {
    "apikey": SUPABASE_KEY,
    "Authorization": "Bearer " + SUPABASE_KEY,
    "Content-Type": "application/json",
}

GPIO.setwarnings(False)
GPIO.setmode(GPIO.BCM)
GPIO.setup(SERVO_PIN, GPIO.OUT)
servo = GPIO.PWM(SERVO_PIN, 50)
servo.start(0)


def set_servo(angle):
    duty = 2.5 + (angle / 18.0)
    servo.ChangeDutyCycle(duty)
    time.sleep(0.3)
    servo.ChangeDutyCycle(0)


def uid_to_hex(uid_int):
    # Convert integer UID from SimpleMFRC522 to uppercase hex string
    raw = hex(uid_int)[2:].upper()
    return raw if len(raw) % 2 == 0 else "0" + raw


set_servo(0)
reader = SimpleMFRC522()
print("=== VVAS RFID Gate Ready (Tap a card) ===")

try:
    while True:
        uid_int, _ = reader.read()
        uid_hex = uid_to_hex(uid_int)
        print("Scanned UID:", uid_hex)

        try:
            res = requests.post(
                SUPABASE_URL,
                headers=HEADERS,
                json={"p_tag_uid": uid_hex},
                timeout=5,
            ).json()
        except Exception as e:
            print("Database error:", e)
            time.sleep(1)
            continue

        if isinstance(res, dict) and res.get("granted"):
            action = res.get("action", "entry").upper()
            print(f"APPROVED ({action}) | UID: {uid_hex} | Logged to database & dashboard -> Opening servo for 5s...")
            set_servo(90)
            time.sleep(5)
            set_servo(0)
            print("Gate closed.")
        else:
            print(f"User is NOT REGISTERED | UID: {uid_hex}")

        time.sleep(1.5)
except KeyboardInterrupt:
    pass
finally:
    servo.stop()
    GPIO.cleanup()
