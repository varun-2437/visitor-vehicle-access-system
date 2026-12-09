"""
RFID Tag Reader & Writer Helper for Raspberry Pi Pico (RC522).
- read_uid(): Reads the unique hex UID of any ISO14443A / MIFARE card or keyfob.
- write_vehicle_data(): Writes up to 16 ASCII bytes (e.g. vehicle plate) to block 4.
- read_vehicle_data(): Reads block 4 text back from the tag.
"""

from mfrc522 import MFRC522
import time

DEFAULT_KEY = [0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF]


class RFIDReaderWriter:
    def __init__(self, spi_id=0, sck=2, mosi=3, miso=4, rst=6, cs=5):
        self.reader = MFRC522(spi_id=spi_id, sck=sck, mosi=mosi, miso=miso, rst=rst, cs=cs)

    def read_uid(self):
        """Returns uppercase hex UID string (e.g. 'A1B2C3D4') if tag present, else None."""
        self.reader.init()
        stat, _ = self.reader.request(self.reader.REQIDL)
        if stat != self.reader.OK:
            return None
        stat, raw_uid = self.reader.anticoll()
        if stat != self.reader.OK or len(raw_uid) < 4:
            return None
        return "".join("{:02X}".format(b) for b in raw_uid[:4])

    def write_block(self, text: str, block_addr: int = 4, key=DEFAULT_KEY) -> bool:
        """Writes up to 16 ASCII characters into `block_addr` (default block 4, safe user data block)."""
        self.reader.init()
        stat, _ = self.reader.request(self.reader.REQIDL)
        if stat != self.reader.OK:
            return False
        stat, raw_uid = self.reader.anticoll()
        if stat != self.reader.OK:
            return False
        if self.reader.select_tag(raw_uid) != self.reader.OK:
            return False
        if self.reader.auth(self.reader.AUTHENT1A, block_addr, key, raw_uid) != self.reader.OK:
            self.reader.stop_crypto1()
            return False

        payload = text.encode("ascii")[:16]
        padded = list(payload) + [0x20] * (16 - len(payload))
        res = self.reader.write(block_addr, padded)
        self.reader.stop_crypto1()
        return res == self.reader.OK

    def read_block(self, block_addr: int = 4, key=DEFAULT_KEY):
        """Reads 16-byte string from `block_addr` if tag is present and authenticated."""
        self.reader.init()
        stat, _ = self.reader.request(self.reader.REQIDL)
        if stat != self.reader.OK:
            return None
        stat, raw_uid = self.reader.anticoll()
        if stat != self.reader.OK:
            return None
        if self.reader.select_tag(raw_uid) != self.reader.OK:
            return None
        if self.reader.auth(self.reader.AUTHENT1A, block_addr, key, raw_uid) != self.reader.OK:
            self.reader.stop_crypto1()
            return None

        data = self.reader.read(block_addr)
        self.reader.stop_crypto1()
        if not data:
            return None
        return bytes(data).decode("ascii", "ignore").strip()


# Standalone interactive test for reading & writing RFID tags
if __name__ == "__main__":
    import config
    rfid = RFIDReaderWriter(
        spi_id=config.RFID_SPI_ID,
        sck=config.RFID_SCK_PIN,
        mosi=config.RFID_MOSI_PIN,
        miso=config.RFID_MISO_PIN,
        rst=config.RFID_RST_PIN,
        cs=config.RFID_CS_PIN,
    )
    print("RFID Reader/Writer Ready.")
    print("1) Place tag to read UID")
    print("2) Uncomment write_block() below to write vehicle number onto tag.")
    while True:
        uid = rfid.read_uid()
        if uid:
            print("Detected RFID UID:", uid)
            # To write a vehicle number onto block 4, uncomment the next 2 lines:
            # ok = rfid.write_block("TN01AB1234", block_addr=4)
            # print("Write success:", ok)
            data = rfid.read_block(4)
            if data:
                print("Block 4 Data:", data)
            time.sleep(1.5)
        time.sleep_ms(100)
