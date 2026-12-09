import base64
import io
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

from PIL import Image

from app import app
from reader import Detection, OCRReading, PlateReader, normalize_registration


class PlateFormatTests(unittest.TestCase):
    def test_common_formats_are_canonicalized(self):
        cases = {
            "tn 42-ae 2578": "TN42AE2578",
            "DL3 CAW 2927": "DL3CAW2927",
            "GJ 01 KR 0001": "GJ01KR0001",
            "24 BH 1234 A": "24BH1234A",
            "21BH0001AZ": "21BH0001AZ",
        }
        for text, expected in cases.items():
            with self.subTest(text=text):
                self.assertEqual(normalize_registration(text), expected)

    def test_other_text_is_rejected_as_a_whole(self):
        for text in (
            "PARKING", "PARKING TN42AE2578", "TN42AE2578 PARKING",
            "ZZ42AE2578", "TN42AE257", "TN42. AE2578", "TN42AE257８",
            "24BH1234I",
        ):
            with self.subTest(text=text):
                self.assertEqual(normalize_registration(text), "")


class OCRConfidenceTests(unittest.TestCase):
    def test_competing_valid_number_reduces_winning_score(self):
        reader = PlateReader()
        crop = Image.new("RGB", (120, 30))
        detection = Detection((0, 0, 120, 30), 0.85)
        initial = OCRReading("TN42AE2578", 0.9)
        alternatives = [OCRReading("TN42AE2578", 0.7), OCRReading("TN42AF2578", 0.98), OCRReading("", 0), OCRReading("", 0)]
        with patch.object(reader, "read_text", return_value=alternatives):
            display_crop, reading, needs_review = reader.compare_reads(crop, [detection], crop, initial)

        result = reader.format_result(display_crop, detection.score, reading, needs_review)
        self.assertEqual(result["number"], "TN42AE2578")
        self.assertEqual(result["confidence"], 53)
        self.assertTrue(result["needs_review"])


class PlateEndpointTests(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.dict(app.config, {"PLATE_DATABASE": Path(directory) / "plates.sqlite3"}))
        self.client = app.test_client()

    def photo(self):
        upload = io.BytesIO()
        Image.new("RGB", (32, 24)).save(upload, "PNG")
        upload.seek(0)
        return upload, "vehicle.png"

    def jpeg_crop(self):
        photo = io.BytesIO()
        Image.new("RGB", (32, 24)).save(photo, "JPEG")
        return "data:image/jpeg;base64," + base64.b64encode(photo.getvalue()).decode()

    @patch("app.reader.predict")
    def test_versioned_api_returns_unique_registration_strings(self, predict):
        predict.return_value = [
            {"number": "TN42AE2578", "confidence": 76, "crop": self.jpeg_crop()},
            {"number": "DL3CAW2927", "confidence": 81, "crop": self.jpeg_crop()},
            {"number": "TN42AE2578", "confidence": 92, "crop": self.jpeg_crop()},
        ]
        response = self.client.post("/api/v1/plates", data={"photo": self.photo(), "mode": "camera"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json, {
            "plates": ["TN42AE2578", "DL3CAW2927"],
            "confidence": {"TN42AE2578": 92, "DL3CAW2927": 81},
        })
        self.assertTrue(predict.call_args.kwargs["camera"])

    @patch("app.reader.predict", return_value=[])
    def test_no_read_returns_an_empty_array(self, _predict):
        response = self.client.post("/api/v1/plates", data={"photo": self.photo()})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json, {"plates": [], "confidence": {}})

    def test_request_accepts_only_one_photo(self):
        response = self.client.post("/api/v1/plates", data={"photo": [self.photo(), self.photo()]})
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json, {"error": "Send one photo per request."})

    @patch("app.reader.predict")
    def test_photo_is_saved_but_live_frame_waits_for_confirmation(self, predict):
        plate = {"number": "TN42AE2578", "confidence": 92, "crop": self.jpeg_crop()}
        predict.return_value = [plate]
        photo = self.client.post("/api/read", data={"photo": self.photo()})
        frame = self.client.post("/api/read", data={"photo": self.photo(), "mode": "camera"})
        self.assertEqual(photo.status_code, 200)
        self.assertEqual(frame.status_code, 200)
        self.assertEqual(self.client.get("/history").get_data(as_text=True).count("Confidence 92/100"), 1)

        capture = {**plate, "confidence": 85, "capture_id": str(uuid4())}
        for _ in range(2):
            self.assertEqual(self.client.post("/api/camera-captures", json=capture).json, {"saved": True})
        history = self.client.get("/history").get_data(as_text=True)
        self.assertEqual(history.count("Confidence 85/100"), 1)
        crop = self.client.get("/history/2/crop")
        self.assertEqual(crop.mimetype, "image/jpeg")
        self.assertEqual(crop.data, base64.b64decode(plate["crop"].split(",", 1)[1]))


if __name__ == "__main__":
    unittest.main()
