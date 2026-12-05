# VVAS Raspberry Pi Pico W Hardware Module (`hardware_pico/`)

Standalone MicroPython code for **RFID Gate Access + Revoking**, **Servo Motor Gate Control**, and **Ultrasonic ANPR Triggering** on a **Raspberry Pi Pico W**.

---

## 1. Files Included
| File | Purpose |
| :--- | :--- |
| `config.py` | Wi-Fi credentials, Supabase URL/Key, GPIO pinout, & `ULTRASONIC_TRIGGER_CM` range |
| `mfrc522.py` | MicroPython SPI driver for RC522 RFID reader/writer |
| `rfid_reader_writer.py` | Read tag UID + read/write 16-byte vehicle data blocks (`if __name__ == "__main__"` standalone test) |
| `rfid_access_controller.py` | Calls Supabase `vvas_verify_rfid` RPC, opens Servo 1 if active, blocks & beeps if revoked/unregistered |
| `servo_control.py` | PWM controller for Servo 1 (RFID Gate) & Servo 2 (ANPR Gate) + standalone test |
| `ultrasonic_sensor.py` | HC-SR04 distance sensor with median filter + standalone range test |
| `main.py` | Combined Pico W entrypoint (RFID gate + Ultrasonic ANPR wake-up trigger) |

---

## 2. Wiring Pinout (Raspberry Pi Pico W)

### RC522 RFID Module (SPI0 — 3.3V ONLY!)
| RC522 Pin | Pico Pin | GPIO |
| :--- | :--- | :--- |
| `3.3V` | `3V3(OUT)` (Pin 36) | — |
| `RST` | Pin 9 | `GP6` |
| `GND` | `GND` | — |
| `MISO` | Pin 6 | `GP4` |
| `MOSI` | Pin 5 | `GP3` |
| `SCK` | Pin 4 | `GP2` |
| `SDA (SS)` | Pin 7 | `GP5` |

### HC-SR04 Ultrasonic Sensor
> **Important:** HC-SR04 `ECHO` outputs 5V! Use a simple resistor voltage divider (e.g. `1kΩ` + `2kΩ`) before connecting `ECHO` to `GP15` so you don't damage the Pico's 3.3V GPIO.

| HC-SR04 Pin | Pico Pin | GPIO |
| :--- | :--- | :--- |
| `VCC` | `VBUS` (5V, Pin 40) | — |
| `TRIG` | Pin 19 | `GP14` |
| `ECHO` | Pin 20 (via 5V→3.3V divider) | `GP15` |
| `GND` | `GND` | — |

### Servo Motors & Status Indicators
| Component | Pico Pin | GPIO |
| :--- | :--- | :--- |
| Servo 1 (RFID Gate) Signal | Pin 21 | `GP16` (Power 5V external / `VBUS`) |
| Servo 2 (ANPR Gate) Signal | Pin 22 | `GP17` (Power 5V external / `VBUS`) |
| Green LED (Granted) | Pin 24 | `GP18` (with `220Ω` resistor) |
| Red LED (Denied/Revoked) | Pin 25 | `GP19` (with `220Ω` resistor) |
| Buzzer | Pin 26 | `GP20` |

---

## 3. Setup & Testing Each Component Separately
1. Flash **MicroPython** firmware for **Raspberry Pi Pico W** using **Thonny IDE**.
2. Edit `config.py` with your Wi-Fi `WIFI_SSID` and `WIFI_PASSWORD` (and later adjust `ULTRASONIC_TRIGGER_CM`).
3. Upload all `.py` files in `hardware_pico/` to the root of the Pico.
4. Test each hardware component individually in Thonny:
   - Run `servo_control.py` → verifies Servo 1 & Servo 2 sweep open/close.
   - Run `ultrasonic_sensor.py` → prints live distance in cm and shows when vehicle enters trigger range.
   - Run `rfid_reader_writer.py` → reads tag UID (copy UID to register it in the Web/Android **RFID Registry**) and lets you write Block 4 data.
5. Run `main.py` → starts the live RFID gate controller + ultrasonic ANPR trigger!
