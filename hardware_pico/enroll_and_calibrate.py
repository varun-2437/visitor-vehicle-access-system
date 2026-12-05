"""
Interactive Calibration & RFID Tag Enrollment Helper for Raspberry Pi Pico W.
Run this in Thonny IDE to:
  1) Calibrate your HC-SR04 ultrasonic range (find exact cm for ULTRASONIC_TRIGGER_CM).
  2) Read an RFID tag UID, optionally write the vehicle plate to Block 4,
     and register the tag directly into Supabase `rfid_tags`!
"""

import json
import time
import urequests

import config
from main import connect_wifi
from rfid_reader_writer import RFIDReaderWriter
from ultrasonic_sensor import UltrasonicSensor


def calibrate_ultrasonic():
    sensor = UltrasonicSensor(
        config.ULTRASONIC_TRIG_PIN,
        config.ULTRASONIC_ECHO_PIN,
        config.ULTRASONIC_TRIGGER_CM,
    )
    print(f"\n[Calibrate] Current ULTRASONIC_TRIGGER_CM = {config.ULTRASONIC_TRIGGER_CM} cm")
    print("[Calibrate] Place your vehicle/model at the desired gate distance (sampling 20 times)...")
    for i in range(20):
        in_range, dist = sensor.is_vehicle_in_range()
        tag = "IN RANGE" if in_range else "clear"
        print(f"  #{i + 1:02d} -> {dist} cm ({tag})")
        time.sleep_ms(500)
    print("[Calibrate] Done! Update ULTRASONIC_TRIGGER_CM in config.py if needed.\n")


def enroll_rfid_tag():
    connect_wifi()
    rfid = RFIDReaderWriter(
        spi_id=config.RFID_SPI_ID,
        sck=config.RFID_SCK_PIN,
        mosi=config.RFID_MOSI_PIN,
        miso=config.RFID_MISO_PIN,
        rst=config.RFID_RST_PIN,
        cs=config.RFID_CS_PIN,
    )
    print("\n[Enroll] Hold an RFID card/keyfob near the RC522 reader...")
    uid = None
    while not uid:
        uid = rfid.read_uid()
        time.sleep_ms(100)

    print(f"[Enroll] Detected Tag UID: {uid}")
    owner = input("Owner Full Name: ").strip()
    plate = input("Vehicle Plate (e.g. TN01AB1234): ").strip().upper()
    role = input("Category [Resident / Faculty / Staff / VIP] (default Resident): ").strip() or "Resident"
    flat = input("Flat / Dept (optional): ").strip()
    write_block = input("Write plate to tag Block 4? (y/n): ").strip().lower() == "y"

    if write_block and plate:
        ok = rfid.write_block(plate, block_addr=4)
        print("[Enroll] Write Block 4:", "OK" if ok else "Failed (UID still usable!)")

    url = f"{config.SUPABASE_URL}/rest/v1/rpc/vvas_register_rfid_tag"
    headers = {
        "apikey": config.SUPABASE_ANON_KEY,
        "Authorization": f"Bearer {config.SUPABASE_ANON_KEY}",
        "Content-Type": "application/json",
    }
    payload = json.dumps({
        "p_tag_uid": uid,
        "p_owner_name": owner,
        "p_vehicle_number": plate,
        "p_role_label": role,
        "p_flat_or_dept": flat or None,
    })
    resp = urequests.post(url, headers=headers, data=payload)
    print("[Enroll] Supabase response:", resp.status_code, resp.text)
    resp.close()


if __name__ == "__main__":
    print("=== VVAS Pico Calibration & Enrollment ===")
    print("1) Calibrate Ultrasonic Sensor Range")
    print("2) Scan & Enroll RFID Tag into Supabase")
    choice = input("Select (1 or 2): ").strip()
    if choice == "1":
        calibrate_ultrasonic()
    elif choice == "2":
        enroll_rfid_tag()
    else:
        print("Invalid selection.")
