"""
HC-SR04 Ultrasonic Distance Sensor Driver for Raspberry Pi Pico.
Triggers the ANPR camera/system ONLY when a vehicle comes within the defined range.
"""

from machine import Pin, time_pulse_us
import time


class UltrasonicSensor:
    def __init__(self, trig_pin: int, echo_pin: int, trigger_cm: float = 50.0):
        self.trig = Pin(trig_pin, Pin.OUT)
        self.echo = Pin(echo_pin, Pin.IN)
        self.trigger_cm = trigger_cm
        self.trig.low()
        time.sleep_ms(50)

    def read_distance_cm(self) -> float:
        """Returns single distance reading in cm, or -1.0 on timeout."""
        self.trig.low()
        time.sleep_us(2)
        self.trig.high()
        time.sleep_us(10)
        self.trig.low()

        duration = time_pulse_us(self.echo, 1, 30000)  # 30ms timeout (~5m max)
        if duration < 0:
            return -1.0
        # Speed of sound ~343 m/s -> 0.0343 cm/us; divide by 2 for round-trip
        return round((duration * 0.0343) / 2.0, 2)

    def get_filtered_distance_cm(self, samples: int = 3) -> float:
        """Takes median of `samples` readings to reject ultrasonic noise spikes."""
        readings = []
        for _ in range(samples):
            d = self.read_distance_cm()
            if d > 0:
                readings.append(d)
            time.sleep_ms(20)
        if not readings:
            return -1.0
        readings.sort()
        return readings[len(readings) // 2]

    def is_vehicle_in_range(self) -> tuple:
        """Returns (in_range: bool, distance_cm: float)."""
        dist = self.get_filtered_distance_cm()
        if dist <= 0:
            return False, dist
        return dist <= self.trigger_cm, dist


# Standalone test when running ultrasonic_sensor.py directly on Pico
if __name__ == "__main__":
    import config
    sensor = UltrasonicSensor(
        config.ULTRASONIC_TRIG_PIN,
        config.ULTRASONIC_ECHO_PIN,
        config.ULTRASONIC_TRIGGER_CM,
    )
    print(f"Ultrasonic test started (trigger <= {config.ULTRASONIC_TRIGGER_CM} cm)...")
    while True:
        in_range, dist = sensor.is_vehicle_in_range()
        status = "VEHICLE IN RANGE -> START ANPR" if in_range else "Clear"
        print(f"Distance: {dist} cm | {status}")
        time.sleep_ms(500)
