"""
Standalone RC522 RFID test for Raspberry Pi Pico (MicroPython).
Save to Pico or run via Thonny / mpremote to verify RC522 wiring & card reads.
"""
import time
from machine import Pin, SPI
from mfrc522 import MFRC522

# Default SPI0 pins for Pico -> RC522
# SCK=GP2, MOSI=GP3, MISO=GP4, CS/SDA=GP5, RST=GP6
reader = MFRC522(spi_id=0, sck=2, mosi=3, miso=4, cs=5, rst=6)

print("=== VVAS RC522 RFID Test ===")
print("Tap an RFID card/keyfob on the reader...")

while True:
    reader.init()
    (stat, tag_type) = reader.request(reader.REQIDL)
    if stat == reader.OK:
        (stat, uid) = reader.SelectTagSN()
        if stat == reader.OK:
            uid_hex = "".join("{:02X}".format(b) for b in uid)
            print("UID|" + uid_hex)
            time.sleep(1)
    time.sleep(0.1)
