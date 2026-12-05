"""
Standalone RC522 RFID Module Hardware Check for Raspberry Pi Pico (No Wi-Fi needed).
1) Verifies SPI communication with RC522 by reading VersionReg (0x37).
   - 0x91 / 0x92 = RC522 chip detected & wired properly!
   - 0x00 / 0xFF = Check 3.3V power & SPI wiring (SCK, MOSI, MISO, SDA/CS, RST).
2) Continuously prints the UID of any RFID card/keyfob placed near the antenna.
"""

import time
from mfrc522 import MFRC522

# SPI0 Pinout on Raspberry Pi Pico
SPI_ID = 0
SCK_PIN = 2    # GP2 (Pin 4)
MOSI_PIN = 3   # GP3 (Pin 5)
MISO_PIN = 4   # GP4 (Pin 6)
CS_PIN = 5     # GP5 (Pin 7) -> RC522 SDA/SS
RST_PIN = 6    # GP6 (Pin 9) -> RC522 RST

rfid = MFRC522(
    spi_id=SPI_ID,
    sck=SCK_PIN,
    mosi=MOSI_PIN,
    miso=MISO_PIN,
    rst=RST_PIN,
    cs=CS_PIN,
)

# Check RC522 Version Register (0x37)
version = rfid._rreg(0x37)
print("RC522 VersionReg:", hex(version))
if version in (0x91, 0x92):
    print("OK: RC522 RFID module detected! Place an RFID tag/card near the reader...")
else:
    print("WARNING: Unexpected version (0x00/0xFF). Check 3.3V power and SPI wires!")

while True:
    rfid.init()
    stat, _ = rfid.request(rfid.REQIDL)
    if stat == rfid.OK:
        stat, raw_uid = rfid.anticoll()
        if stat == rfid.OK and len(raw_uid) >= 4:
            uid_hex = "".join("{:02X}".format(b) for b in raw_uid[:4])
            print("Card/Tag Detected! UID =", uid_hex)
            time.sleep(1.2)
    time.sleep_ms(100)
