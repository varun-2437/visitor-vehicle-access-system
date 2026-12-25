import time
import sys
import select
import json
import os
import ubinascii
from machine import Pin, PWM, time_pulse_us
from mfrc522 import MFRC522

reader = MFRC522(spi_id=0, sck=18, mosi=19, miso=16, cs=17, rst=20)
servo = PWM(Pin(6))
servo.freq(50)
trig = Pin(14, Pin.OUT)
echo = Pin(15, Pin.IN)
trig.value(0)
CLOSED_US = 1000
OPEN_US = 1500
HOLD_SECONDS = 5


def set_servo(pulse_us):
    servo.duty_u16(int(pulse_us * 65535 / 20000))


def send(message):
    print(json.dumps(message))


def open_servo_cycle(meta):
    msg_open = {'type': 'gate', 'status': 'opening_command_sent'}
    msg_close = {'type': 'gate', 'status': 'closing_command_sent'}
    for k, v in meta.items():
        msg_open[k] = v
        msg_close[k] = v
    send(msg_open)
    try:
        set_servo(OPEN_US)
        time.sleep(HOLD_SECONDS)
    finally:
        set_servo(CLOSED_US)
    send(msg_close)


def distance_cm():
    trig.value(0)
    time.sleep_us(5)
    trig.value(1)
    time.sleep_us(10)
    trig.value(0)
    duration = time_pulse_us(echo, 1, 30000)
    return duration * 0.0343 / 2 if duration >= 0 else None


poll = select.poll()
poll.register(sys.stdin, select.POLLIN)
last_uid = None
last_seen = time.ticks_ms()
last_ultra = time.ticks_add(time.ticks_ms(), -500)
last_trigger_ms = time.ticks_add(time.ticks_ms(), -5000)
vehicle_present = False
clear_count = 0
set_servo(CLOSED_US)
send({'type': 'ready'})

try:
    while True:
        # Handle incoming ANPR/QR gate commands or pings without blocking sensor loops
        while poll.poll(0):
            raw_line = sys.stdin.readline().strip()
            if not raw_line:
                continue
            try:
                cmd = json.loads(raw_line)
            except (ValueError, TypeError):
                continue
            if not isinstance(cmd, dict):
                continue
            if cmd.get('type') == 'open_gate':
                open_servo_cycle({
                    'source': cmd.get('source', 'anpr'),
                    'plate': cmd.get('plate', ''),
                    'action': cmd.get('action', 'entry'),
                })
            elif cmd.get('type') == 'ping':
                send({'type': 'pong'})

        now = time.ticks_ms()
        if time.ticks_diff(now, last_ultra) >= 500:
            last_ultra = now
            dist = distance_cm()
            if dist is not None and 2 <= dist < 25:
                clear_count = 0
                if not vehicle_present or time.ticks_diff(now, last_trigger_ms) >= 4000:
                    is_repeat = vehicle_present
                    vehicle_present = True
                    last_trigger_ms = now
                    send({
                        'type': 'vehicle_detected',
                        'distance_cm': round(dist, 1),
                        'repeat': is_repeat,
                    })
            elif dist is not None and dist >= 30:
                clear_count += 1
                if vehicle_present and clear_count >= 3:
                    vehicle_present = False
                    send({'type': 'vehicle_cleared', 'distance_cm': round(dist, 1)})
            else:
                clear_count = 0

        status, _ = reader.request(reader.REQIDL)
        uid_text = None
        if status == reader.OK:
            status, uid = reader.anticoll()
            if status == reader.OK and len(uid) >= 5:
                uid_text = ''.join('{:02X}'.format(b) for b in uid[:4])
        now = time.ticks_ms()
        if uid_text is None:
            if time.ticks_diff(now, last_seen) > 1000:
                last_uid = None
            time.sleep_ms(100)
            continue
        last_seen = now
        if uid_text == last_uid:
            time.sleep_ms(100)
            continue
        last_uid = uid_text
        scan_id = ubinascii.hexlify(os.urandom(8)).decode()
        send({'type': 'scan', 'uid': uid_text, 'id': scan_id})
        deadline = time.ticks_add(time.ticks_ms(), 20000)
        answered = False
        while time.ticks_diff(deadline, time.ticks_ms()) > 0:
            if not poll.poll(100):
                continue
            try:
                reply = json.loads(sys.stdin.readline().strip())
            except (ValueError, TypeError):
                continue
            if not isinstance(reply, dict):
                continue
            if reply.get('type') == 'open_gate':
                open_servo_cycle({
                    'source': reply.get('source', 'anpr'),
                    'plate': reply.get('plate', ''),
                    'action': reply.get('action', 'entry'),
                })
                continue
            if reply.get('id') != scan_id:
                continue
            answered = True
            if reply.get('allow') is True:
                open_servo_cycle({'uid': uid_text, 'source': 'rfid_fallback'})
            elif reply.get('job_completed') is True:
                send({'type': 'rfid_job_done', 'uid': uid_text})
            break
        if not answered:
            send({'type': 'timeout', 'uid': uid_text})
        time.sleep_ms(100)
except KeyboardInterrupt:
    pass
finally:
    servo.deinit()
