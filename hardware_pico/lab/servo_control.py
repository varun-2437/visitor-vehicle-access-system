"""
MicroPython Servo Motor Controller for Raspberry Pi Pico.
Supports testing each servo independently or driving Entry/Exit gate barriers.
"""

from machine import Pin, PWM
import time


class GateServo:
    def __init__(self, pin_num: int, close_angle: int = 0, open_angle: int = 90, name: str = "GateServo"):
        self.name = name
        self.close_angle = close_angle
        self.open_angle = open_angle
        self.pwm = PWM(Pin(pin_num))
        self.pwm.freq(50)  # Standard 50Hz servo PWM
        self.current_angle = close_angle
        self.set_angle(close_angle)

    def _angle_to_duty_u16(self, angle: int) -> int:
        # Maps 0..180 degrees to ~0.5ms..2.5ms pulse width in 16-bit duty (0..65535)
        clamped = max(0, min(180, angle))
        min_duty = 1638   # ~0.5ms / 20ms * 65535
        max_duty = 8192   # ~2.5ms / 20ms * 65535
        return int(min_duty + (clamped / 180.0) * (max_duty - min_duty))

    def set_angle(self, angle: int):
        self.pwm.duty_u16(self._angle_to_duty_u16(angle))
        self.current_angle = angle

    def smooth_move(self, target_angle: int, step_delay_ms: int = 15):
        step = 2 if target_angle >= self.current_angle else -2
        for angle in range(self.current_angle, target_angle, step):
            self.set_angle(angle)
            time.sleep_ms(step_delay_ms)
        self.set_angle(target_angle)

    def open_gate(self):
        print(f"[{self.name}] Opening gate ({self.open_angle} deg)...")
        self.smooth_move(self.open_angle)

    def close_gate(self):
        print(f"[{self.name}] Closing gate ({self.close_angle} deg)...")
        self.smooth_move(self.close_angle)

    def open_and_auto_close(self, hold_seconds: int = 4):
        self.open_gate()
        time.sleep(hold_seconds)
        self.close_gate()

    def deinit(self):
        self.pwm.deinit()


# Standalone test when running servo_control.py directly on Pico
if __name__ == "__main__":
    import config
    servo1 = GateServo(config.SERVO_ENTRY_PIN, config.SERVO_CLOSE_ANGLE, config.SERVO_OPEN_ANGLE, "Entry_Servo")
    servo2 = GateServo(config.SERVO_EXIT_PIN, config.SERVO_CLOSE_ANGLE, config.SERVO_OPEN_ANGLE, "Exit_Servo")
    try:
        print("Testing Entry Gate Servo (GP6)...")
        servo1.open_and_auto_close(2)
        time.sleep(1)
        print("Testing Exit Gate Servo (GP7)...")
        servo2.open_and_auto_close(2)
    finally:
        servo1.deinit()
        servo2.deinit()
