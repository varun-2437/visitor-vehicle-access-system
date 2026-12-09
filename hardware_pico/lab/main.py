"""
Main Entrypoint for Raspberry Pi Pico W Gate Controller (Lab Pinout).
1. Connects to Wi-Fi.
2. Polls Admin Read/Write/Rewrite hardware jobs from Supabase.
3. Polls RC522 RFID reader (GP16-GP20):
   - Active RFID tag -> opens Entry Servo (GP6) on entry or Exit Servo (GP7) on exit.
   - Revoked / unregistered tag -> keeps gate closed & blinks onboard LED.
4. Monitors HC-SR04 Ultrasonic sensor (GP14/GP15):
   - Triggers ANPR system ONLY when a vehicle enters `ULTRASONIC_TRIGGER_CM`.
5. Monitors Push Button (GP9 -> GND):
   - Manual Exit / Gate open override on Exit Servo (GP7).
"""

import network
import time
from machine import Pin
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
    """Notifies the ANPR server that a vehicle is within ultrasonic range."""
    print(f"[ULTRASONIC] Vehicle detected at {distance_cm} cm -> Starting ANPR system...")
    try:
        url = f"{config.ANPR_BACKEND_URL}/api/anpr/ultrasonic-trigger"
        resp = urequests.post(url, json={"distance_cm": distance_cm, "trigger": True})
        resp.close()
    except Exception as e:
        print("[ULTRASONIC] ANPR trigger note:", e)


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
    entry_servo = GateServo(
        pin_num=config.SERVO_ENTRY_PIN,
        close_angle=config.SERVO_CLOSE_ANGLE,
        open_angle=config.SERVO_OPEN_ANGLE,
        name="Entry_Servo",
    )
    exit_servo = GateServo(
        pin_num=config.SERVO_EXIT_PIN,
        close_angle=config.SERVO_CLOSE_ANGLE,
        open_angle=config.SERVO_OPEN_ANGLE,
        name="Exit_Servo",
    )
    ultrasonic = UltrasonicSensor(
        trig_pin=config.ULTRASONIC_TRIG_PIN,
        echo_pin=config.ULTRASONIC_ECHO_PIN,
        trigger_cm=config.ULTRASONIC_TRIGGER_CM,
    )
    push_button = Pin(config.PUSH_BUTTON_PIN, Pin.IN, Pin.PULL_UP)
    rfid_controller = RFIDAccessController(rfid_rw, entry_servo, exit_servo)

    last_anpr_trigger_ms = 0
    print("[VVAS Pico Lab] System Ready. Waiting for RFID, Ultrasonic, or Push Button...")

    while True:
        # 1. Admin Read / Write / Rewrite jobs from Web/Android
        rfid_controller.process_pending_hardware_job()

        # 2. RFID Tap-to-Enter / Tap-to-Exit
        rfid_controller.check_and_process()

        # 3. Ultrasonic range trigger for ANPR
        in_range, dist_cm = ultrasonic.is_vehicle_in_range()
        if in_range:
            now = time.ticks_ms()
            if time.ticks_diff(now, last_anpr_trigger_ms) >= config.ULTRASONIC_COOLDOWN_MS:
                last_anpr_trigger_ms = now
                trigger_anpr_system(dist_cm)

        # 4. Push button manual exit gate trigger (Active LOW)
        if push_button.value() == 0:
            time.sleep_ms(30)  # Debounce
            if push_button.value() == 0:
                print("[BUTTON] Manual gate button pressed -> Opening Exit Servo...")
                exit_servo.open_and_auto_close(config.GATE_OPEN_HOLD_SEC)
                while push_button.value() == 0:
                    time.sleep_ms(20)

        time.sleep_ms(80)


if __name__ == "__main__":
    main()
