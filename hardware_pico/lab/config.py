# ==============================================================================
# VVAS Raspberry Pi Pico W Hardware Configuration (Lab Pinout)
# ==============================================================================

WIFI_SSID = "YOUR_WIFI_SSID"
WIFI_PASSWORD = "YOUR_WIFI_PASSWORD"

# Supabase Direct REST / RPC Configuration (for RFID verification & logging)
SUPABASE_URL = "https://dvwrtqhwzzwdgfanimnd.supabase.co"
SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImR2d3J0cWh3enp3ZGdmYW5pbW5kIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzUwMjY0NTEsImV4cCI6MjA5MDYwMjQ1MX0.Y85j2tQ65z9y6vR6mE94-6G2L8lK18B4X75b3R9y5zM"

# Raspberry Pi 4 / ANPR Backend URL (optional)
ANPR_BACKEND_URL = "http://raspberrypi.local:8000"

# ------------------------------------------------------------------------------
# RFID RC522 (SPI0) Pins — Matches Lab Checklist
# ------------------------------------------------------------------------------
RFID_SPI_ID = 0
RFID_MISO_PIN = 16              # GP16, pin 21
RFID_CS_PIN = 17                # GP17, pin 22 (SDA / SS)
RFID_SCK_PIN = 18               # GP18, pin 24
RFID_MOSI_PIN = 19              # GP19, pin 25
RFID_RST_PIN = 20               # GP20, pin 26
RFID_SCAN_COOLDOWN_MS = 3000    # Prevent double-scanning same tag

# ------------------------------------------------------------------------------
# HC-SR04 Ultrasonic Sensor Pins
# ------------------------------------------------------------------------------
ULTRASONIC_TRIG_PIN = 14        # GP14, pin 19
ULTRASONIC_ECHO_PIN = 15        # GP15, pin 20 (via 10k/20k 5V -> 3.3V divider)
ULTRASONIC_TRIGGER_CM = 50.0    # Adjust exact trigger range in cm as needed
ULTRASONIC_COOLDOWN_MS = 4000   # Minimum ms between ANPR wake-up triggers

# ------------------------------------------------------------------------------
# Servo Motor Pins & Angles
# ------------------------------------------------------------------------------
SERVO_ENTRY_PIN = 6             # GP6, pin 9  (Entry Servo, external +5V supply 1)
SERVO_EXIT_PIN = 7              # GP7, pin 10 (Exit Servo, external +5V supply 2)
SERVO_CLOSE_ANGLE = 0           # Barrier down (degrees)
SERVO_OPEN_ANGLE = 90           # Barrier up (degrees)
GATE_OPEN_HOLD_SEC = 4          # Seconds to hold gate open before closing

# ------------------------------------------------------------------------------
# Push Button (Manual Exit / Gate Trigger)
# ------------------------------------------------------------------------------
PUSH_BUTTON_PIN = 9             # GP9, pin 12 (Other terminal -> GND, pin 13)
