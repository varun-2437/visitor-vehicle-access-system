# ==============================================================================
# VVAS Raspberry Pi Pico W Hardware Configuration
# ==============================================================================
# Update Wi-Fi credentials and adjust GPIO pins / ultrasonic threshold as needed.

WIFI_SSID = "YOUR_WIFI_SSID"
WIFI_PASSWORD = "YOUR_WIFI_PASSWORD"

# Supabase Direct REST / RPC Configuration (for RFID verification & logging)
SUPABASE_URL = "https://dvwrtqhwzzwdgfanimnd.supabase.co"
SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImR2d3J0cWh3enp3ZGdmYW5pbW5kIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzUwMjY0NTEsImV4cCI6MjA5MDYwMjQ1MX0.Y85j2tQ65z9y6vR6mE94-6G2L8lK18B4X75b3R9y5zM"

# Optional LAN FastAPI ANPR Backend URL (triggered when ultrasonic detects vehicle)
ANPR_BACKEND_URL = "http://192.168.1.100:8000"

# ------------------------------------------------------------------------------
# Ultrasonic Sensor (HC-SR04) Settings
# ------------------------------------------------------------------------------
ULTRASONIC_TRIG_PIN = 14        # GP14
ULTRASONIC_ECHO_PIN = 15        # GP15 (Use voltage divider 5V -> 3.3V!)
ULTRASONIC_TRIGGER_CM = 50.0    # TODO: Adjust exact trigger range in cm later
ULTRASONIC_COOLDOWN_MS = 4000   # Minimum ms between ANPR wake-up triggers

# ------------------------------------------------------------------------------
# Servo Motor Pins & Angles
# ------------------------------------------------------------------------------
SERVO_RFID_GATE_PIN = 16        # GP16 - Servo 1 (Opens on valid RFID tag)
SERVO_ANPR_GATE_PIN = 17        # GP17 - Servo 2 (Opens on ANPR/QR approval)
SERVO_CLOSE_ANGLE = 0           # Barrier down (degrees)
SERVO_OPEN_ANGLE = 90           # Barrier up (degrees)
GATE_OPEN_HOLD_SEC = 4          # Seconds to hold gate open before closing

# ------------------------------------------------------------------------------
# RFID RC522 (SPI0) Pins
# ------------------------------------------------------------------------------
RFID_SPI_ID = 0
RFID_SCK_PIN = 2                # GP2
RFID_MOSI_PIN = 3               # GP3
RFID_MISO_PIN = 4               # GP4
RFID_CS_PIN = 5                 # GP5 (SDA / SS)
RFID_RST_PIN = 6                # GP6
RFID_SCAN_COOLDOWN_MS = 3000    # Prevent double-scanning same tag

# ------------------------------------------------------------------------------
# Status Indicator Pins (Optional LEDs / Buzzer)
# ------------------------------------------------------------------------------
LED_GREEN_PIN = 18              # GP18 - Access Granted
LED_RED_PIN = 19                # GP19 - Access Denied / Revoked
BUZZER_PIN = 20                 # GP20 - Passive/Active Buzzer
