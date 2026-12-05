/*
 * VVAS - RC522 RFID Test Sketch for Raspberry Pi Pico (Arduino IDE)
 * Supports BOTH:
 *   1) Official "Arduino Mbed OS RP2040 Boards" (uses default SPI pins GP16/GP18/GP19)
 *   2) Earle Philhower "Raspberry Pi Pico/RP2040" (uses GP2/GP3/GP4)
 *
 * Library: "MFRC522" (by GithubCommunity) from Library Manager.
 */

#include <SPI.h>
#include <MFRC522.h>

#if defined(ARDUINO_ARCH_MBED)
  // Official Arduino Mbed OS RP2040 default SPI0 pins:
  //   RC522 MISO -> GP16 (Pin 21)
  //   RC522 SCK  -> GP18 (Pin 24)
  //   RC522 MOSI -> GP19 (Pin 25)
  //   RC522 SDA  -> GP17 (Pin 22)
  //   RC522 RST  -> GP20 (Pin 26)
  #define SS_PIN   17
  #define RST_PIN  20
#else
  // Earle Philhower RP2040 core pins:
  #define SCK_PIN   2   // GP2 (Pin 4)
  #define MOSI_PIN  3   // GP3 (Pin 5)
  #define MISO_PIN  4   // GP4 (Pin 6)
  #define SS_PIN    5   // GP5 (Pin 7)
  #define RST_PIN   6   // GP6 (Pin 9)
#endif

MFRC522 mfrc522(SS_PIN, RST_PIN);

void setup() {
  Serial.begin(115200);
  while (!Serial) {
    delay(10);
  }

#if !defined(ARDUINO_ARCH_MBED)
  SPI.setSCK(SCK_PIN);
  SPI.setTX(MOSI_PIN);
  SPI.setRX(MISO_PIN);
#endif
  SPI.begin();

  mfrc522.PCD_Init();
  delay(50);

  Serial.println("=== VVAS RC522 RFID Reader (Arduino IDE) ===");
  mfrc522.PCD_DumpVersionToSerial();
  Serial.println("Tap an RFID card/keyfob near the reader...");
}

void loop() {
  if (!mfrc522.PICC_IsNewCardPresent()) return;
  if (!mfrc522.PICC_ReadCardSerial()) return;

  String uidStr = "";
  for (byte i = 0; i < mfrc522.uid.size; i++) {
    if (mfrc522.uid.uidByte[i] < 0x10) uidStr += "0";
    uidStr += String(mfrc522.uid.uidByte[i], HEX);
  }
  uidStr.toUpperCase();

  Serial.print("RFID Card Detected! UID: ");
  Serial.println(uidStr);

  mfrc522.PICC_HaltA();
  mfrc522.PCD_StopCrypto1();
  delay(1000);
}
