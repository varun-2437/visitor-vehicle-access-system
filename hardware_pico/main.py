"""
VVAS Raspberry Pi Pico Controller (USB Serial -> mac_bridge.py / pi_bridge.py)
Pinout:
  - MFRC522 RFID (SPI0): SCK=GP18, MOSI=GP19, MISO=GP16, CS/SDA=GP17, RST=GP20
  - HC-SR04 Ultrasonic: TRIG=GP14, ECHO=GP15
  - Entry Servo (RFID): GP6 (opens 5s, auto-closes)
  - Exit Servo (QR/ANPR): GP7 (opens 5s, auto-closes)
"""

import sys
import time
import uselect
from machine import Pin, PWM, time_pulse_us
from mfrc522 import MFRC522


def set_servo_angle(pwm, angle):
    duty = int(1638 + (angle / 180.0) * (8192 - 1638))
    pwm.duty_u16(duty)


def measure_cm(trig, echo):
    trig.low()
    time.sleep_us(2)
    trig.high()
    time.sleep_us(10)
    trig.low()
    dur = time_pulse_us(echo, 1, 25000)
    if dur < 0:
        return None
    return (dur * 0.0343) / 2.0


def main():
    reader = MFRC522(spi_id=0, sck=18, mosi=19, miso=16, cs=17, rst=20)
    time.sleep_ms(50)

    trig = Pin(14, Pin.OUT)
    echo = Pin(15, Pin.IN)

    entry_servo = PWM(Pin(6))
    entry_servo.freq(50)
    set_servo_angle(entry_servo, 0)

    exit_servo = PWM(Pin(7))
    exit_servo.freq(50)
    set_servo_angle(exit_servo, 0)

    poll = uselect.poll()
    poll.register(sys.stdin, uselect.POLLIN)

    last_sensor_ms = 0
    last_uid = None
    last_uid_ms = 0
    entry_close_ms = 0
    exit_close_ms = 0

    print("VVAS Pico Ready")

    while True:
        now = time.ticks_ms()

        # Non-blocking 5s auto-close for both servos
        if entry_close_ms and time.ticks_diff(now, entry_close_ms) >= 0:
            set_servo_angle(entry_servo, 0)
            entry_close_ms = 0
        if exit_close_ms and time.ticks_diff(now, exit_close_ms) >= 0:
            set_servo_angle(exit_servo, 0)
            exit_close_ms = 0

        # Commands from mac_bridge.py
        if poll.poll(0):
            line = sys.stdin.readline().strip()
            if line.startswith("OPEN|"):
                action = line.split("|", 1)[1].lower()
                if action == "exit":
                    set_servo_angle(exit_servo, 90)
                    exit_close_ms = time.ticks_add(now, 5000)
                else:
                    set_servo_angle(entry_servo, 90)
                    entry_close_ms = time.ticks_add(now, 5000)

        # Simultaneous 0.5s polling for RFID & Ultrasonic
        if time.ticks_diff(now, last_sensor_ms) >= 500:
            last_sensor_ms = now

            (stat, _) = reader.request(reader.REQALL)
            if stat == reader.OK:
                (stat, uid) = reader.anticoll()
                if stat == reader.OK:
                    uid_hex = "".join("{:02X}".format(b) for b in uid[:4])
                    if uid_hex != last_uid or time.ticks_diff(now, last_uid_ms) > 2500:
                        last_uid = uid_hex
                        last_uid_ms = now
                        print("UID|" + uid_hex)

            dist = measure_cm(trig, echo)
            if dist is not None and 2.0 <= dist <= 100.0:
                print("ULTRA|{:.2f}".format(dist))

        time.sleep(0.02)


if __name__ == "__main__":
    main()
