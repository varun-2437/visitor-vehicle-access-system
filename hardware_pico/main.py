"""
Main Entrypoint for Raspberry Pi Pico W Gate Controller.
1. Connects to Wi-Fi.
2. Continuously polls RC522 RFID reader:
   - Registered & active RFID tag -> opens RFID Gate Servo (Servo 1) & logs entry/exit in Supabase.
   - Unregistered or revoked RFID tag -> keeps gate closed & sounds deny beep.
3. Monitors HC-SR04 Ultrasonic sensor:
   - Starts/triggers ANPR system ONLY when a vehicle comes within `ULTRASONIC_TRIGGER_CM`.
"""

import network
import time
import urequests

import config
from rfid_reader_writer import RFIDReaderWriter
from rfid_access_controller import RFIDAccessController
from servo_control import GateServo
from ultrasonic_sensor import UltrasonicSensor


def connect_wifi():
    wlan = network.WLAN(network.STA_IF)
    wlan.active(True)
    if wlan.isconnected():
        print("[WiFi] Already connected:", wlan.ifconfig()[0])
        return wlan

    print(f"[WiFi] Connecting to {config.WIFI_SSID}...")
    wlan.connect(config.WIFI_SSID, config.WIFI_PASSWORD)
    timeout = 20
    while not wlan.isconnected() and timeout > 0:
        time.sleep(0.5)
        timeout -= 0.5

    if wlan.isconnected():
        print("[WiFi] Connected! IP:", wlan.ifconfig()[0])
    else:
        print("[WiFi] Connection failed — check SSID/password in config.py")
    return wlan


def trigger_anpr_system(distance_cm: float):
    """Notifies the LAN ANPR server (or GateCam) that a vehicle is in range."""
    print(f"[ULTRASONIC] Vehicle detected at {distance_cm} cm -> Starting ANPR system...")
    try:
        url = f"{config.ANPR_BACKEND_URL}/api/anpr/ultrasonic-trigger"
        resp = urequests.post(url, json={"distance_cm": distance_cm, "trigger": True})
        resp.close()
    except Exception as e:
        # ANPR server may not be running yet during standalone RFID testing
        print("[ULTRASONIC] ANPR trigger signal note:", e)


def main():
    connect_wifi()

    rfid_rw = RFIDReaderWriter(
        spi_id=config.RFID_SPI_ID,
        sck=config.RFID_SCK_PIN,
        mosi=config.RFID_MOSI_PIN,
        miso=config.RFID_MISO_PIN,
        rst=config.RFID_RST_PIN,
        cs=config.RFID_CS_PIN,
    )
    servo_rfid = GateServo(
        pin_num=config.SERVO_RFID_GATE_PIN,
        close_angle=config.SERVO_CLOSE_ANGLE,
        open_angle=config.SERVO_OPEN_ANGLE,
        name="RFID_Gate_Servo",
    )
    servo_anpr = GateServo(
        pin_num=config.SERVO_ANPR_GATE_PIN,
        close_angle=config.SERVO_CLOSE_ANGLE,
        open_angle=config.SERVO_OPEN_ANGLE,
        name="ANPR_Gate_Servo",
    )
    ultrasonic = UltrasonicSensor(
        trig_pin=config.ULTRASONIC_TRIG_PIN,
        echo_pin=config.ULTRASONIC_ECHO_PIN,
        trigger_cm=config.ULTRASONIC_TRIGGER_CM,
    )
    rfid_controller = RFIDAccessController(rfid_rw, servo_rfid)

    last_anpr_trigger_ms = 0
    print("[VVAS Pico] System Ready. Waiting for RFID tags or vehicle in ultrasonic range...")

    while True:
        # 1. Check for Admin Read / Write / Rewrite hardware jobs
        rfid_controller.process_pending_hardware_job()

        # 2. Check RFID Tag Access (Direct tap-to-enter / tap-to-exit)
        rfid_controller.check_and_process()

        # 2. Check Ultrasonic Sensor (Only wake ANPR when vehicle is within defined range)
        in_range, dist_cm = ultrasonic.is_vehicle_in_range()
        if in_range:
            now = time.ticks_ms()
            if time.ticks_diff(now, last_anpr_trigger_ms) >= config.ULTRASONIC_COOLDOWN_MS:
                last_anpr_trigger_ms = now
                trigger_anpr_system(dist_cm)

        time.sleep_ms(100)


if __name__ == "__main__":
    main()
