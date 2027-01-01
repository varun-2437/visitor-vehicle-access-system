"""Locate plates with YOLO and read each crop with TrOCR."""
import base64
import io
import math
import os
import re
from collections import Counter
from dataclasses import dataclass
from threading import Lock

from PIL import Image, ImageEnhance, ImageOps

from download_models import DETECTOR_PATH, MODEL_DIR, verified_detector

# Keep Ultralytics caches with the local model files.
os.environ.setdefault("YOLO_CONFIG_DIR", str(MODEL_DIR / "ultralytics"))
os.environ.setdefault("YOLO_OFFLINE", "true")
os.environ.setdefault("YOLO_AUTOINSTALL", "false")

STATE_CODES = frozenset(
    "AN AP AR AS BR CG CH DD DL DN GA GJ HP HR JH JK KA KL LA LD MH ML MN MP MZ "
    "NL OD OR PB PY RJ SK TG TN TR TS UA UK UP WB".split()
)
STATE_PLATE = re.compile(r"[A-Z]{2}[0-9]{1,2}[A-Z]{1,3}[0-9]{4}")
BH_PLATE = re.compile(r"[0-9]{2}BH[0-9]{4}[A-HJ-NP-Z]{1,2}")
PLATE_SEPARATORS = re.compile(r"[\s-]+")


class ModelsUnavailable(RuntimeError):
    pass


def normalize_registration(text):
    compact = PLATE_SEPARATORS.sub("", text)
    if not compact.isascii():
        return ""
    number = compact.upper()
    if BH_PLATE.fullmatch(number) or (number[:2] in STATE_CODES and STATE_PLATE.fullmatch(number)):
        return number
    return ""


@dataclass(frozen=True)
class OCRReading:
    number: str
    confidence: float


@dataclass(frozen=True)
class Detection:
    bounds: tuple[float, float, float, float]
    score: float

    def crop(self, image):
        return image.crop(tuple(map(int, self.bounds)))

    def overlaps(self, other):
        x1, y1, x2, y2 = self.bounds
        ox1, oy1, ox2, oy2 = other.bounds
        width = max(0, min(x2, ox2) - max(x1, ox1))
        height = max(0, min(y2, oy2) - max(y1, oy1))
        smaller_area = min((x2 - x1) * (y2 - y1), (ox2 - ox1) * (oy2 - oy1))
        return width * height >= smaller_area * 0.70


def join_rows(top, bottom):
    height = max(top.height, bottom.height)
    joined = Image.new("RGB", (top.width + bottom.width, height), (240, 240, 240))
    joined.paste(top, (0, (height - top.height) // 2))
    joined.paste(bottom, (top.width, (height - bottom.height) // 2))
    return joined


def alternate_views(crop):
    if crop.width > 850 or crop.height > 400:
        crop = crop.copy()
        crop.thumbnail((850, 400), Image.Resampling.BILINEAR)
    gray = ImageOps.autocontrast(crop.convert("L"), cutoff=1)
    if crop.width / crop.height >= 2.7:
        return (
            gray,
            ImageEnhance.Contrast(gray).enhance(1.6),
            ImageOps.invert(gray),
            crop.convert("HSV").getchannel("S"),
        )

    # Trim the plate border before putting the two rows on one line.
    width, height = crop.size
    left, right = round(width * 0.21), round(width * 0.92)
    return tuple(
        join_rows(
            crop.crop((left, round(height * 0.12), right, round(height * split))),
            crop.crop((left, round(height * split), right, round(height * 0.85))),
        )
        for split in (0.45, 0.52, 0.57)
    )


class PlateReader:
    def __init__(self):
        self.lock = Lock()
        self.detector = None
        self.device = "cpu"
        self.special_ids = None

    def load_models(self):
        ocr_path = MODEL_DIR / "trocr_plate"
        if not verified_detector(DETECTOR_PATH) or not (ocr_path / "model.safetensors").is_file():
            raise ModelsUnavailable("The model files are missing or incomplete. Run python download_models.py.")

        import torch
        from transformers import TrOCRProcessor, VisionEncoderDecoderModel
        from ultralytics import YOLO

        if torch.cuda.is_available():
            self.device = "cuda"
        elif getattr(torch.backends, "mps", None) and torch.backends.mps.is_available():
            self.device = "mps"
        else:
            self.device = "cpu"
            cpu_count = os.cpu_count() or 2
            torch.set_num_threads(max(1, min(cpu_count, int(os.getenv("PLATE_READER_THREADS", str(cpu_count))))))

        self.processor = TrOCRProcessor.from_pretrained(ocr_path, local_files_only=True, backend="torchvision")
        self.ocr_model = VisionEncoderDecoderModel.from_pretrained(ocr_path, local_files_only=True).eval().to(self.device)
        self.special_ids = torch.tensor(self.processor.tokenizer.all_special_ids, device=self.device)
        self.detector = YOLO(DETECTOR_PATH, task="detect")

    def warmup(self):
        """Preload models and run one tiny dummy detection so the first real request is fast."""
        with self.lock:
            if self.detector is None:
                self.load_models()
            dummy = Image.new("RGB", (320, 240), (128, 128, 128))
            self.detect(dummy, 320, 0.9)

    def read_text(self, crops):
        import torch

        readings = []
        special_ids = self.special_ids if self.special_ids is not None else torch.tensor(self.processor.tokenizer.all_special_ids, device=self.device)
        # Generation scores contain the whole vocabulary for each beam and step.
        with torch.inference_mode():
            for start in range(0, len(crops), 5):
                pixels = self.processor(images=crops[start:start + 5], return_tensors="pt").pixel_values.to(self.device)
                generated = self.ocr_model.generate(
                    pixels, max_new_tokens=18, num_beams=3, return_dict_in_generate=True, output_scores=True
                )
                scores = self.ocr_model.compute_transition_scores(
                    generated.sequences, generated.scores, generated.beam_indices
                )
                tokens = generated.sequences[:, -scores.shape[1]:]
                actual_tokens = (generated.beam_indices[:, :scores.shape[1]] >= 0) & ~torch.isin(tokens, special_ids)
                # Average log probabilities so longer registrations are scored on the same scale.
                token_count = actual_tokens.sum(dim=1).clamp(min=1)
                mean_score = scores.masked_fill(~actual_tokens, 0).sum(dim=1) / token_count
                confidence = mean_score.clamp(max=0).exp().tolist()
                texts = self.processor.batch_decode(generated.sequences, skip_special_tokens=True)
                readings.extend(OCRReading(normalize_registration(text), score) for text, score in zip(texts, confidence))
        return readings

    def detect(self, image, size, threshold):
        result = self.detector.predict(
            image, imgsz=size, conf=threshold, iou=0.45, device=self.device, verbose=False
        )[0]
        detections = []
        for bounds, score in zip(result.boxes.xyxy.tolist(), result.boxes.conf.tolist()):
            x1, y1, x2, y2 = map(int, bounds)
            if x2 - x1 >= 16 and y2 - y1 >= 12 and x2 - x1 >= 0.9 * (y2 - y1):
                detections.append(Detection(tuple(bounds), score))
        return detections

    def predict(self, image, *, camera=False):
        # The detector shares a predictor between calls, so run one request at a time.
        with self.lock:
            if self.detector is None:
                self.load_models()

            detailed_photo = max(image.size) > 1600
            if detailed_photo:
                image = image.copy()
                image.thumbnail((1600, 1600), Image.Resampling.BILINEAR)

            # Sample live frames with one detector pass so the preview can keep scanning.
            detected = self.detect(image, 960, 0.25) if camera else self.detect(image, 640, 0.30)
            strong_hit = any(d.score >= 0.55 for d in detected)
            second_pass = not camera and (not detected or (detailed_photo and not strong_hit))
            if second_pass:
                detected.extend(self.detect(image, 960, 0.20))
                if not any(d.score >= 0.55 for d in detected):
                    monochrome = ImageOps.autocontrast(image.convert("L")).convert("RGB")
                    detected.extend(self.detect(monochrome, 960, 0.20))

            regions = []
            for detection in sorted(detected, key=lambda item: item.score, reverse=True):
                overlapping = next((region for region in regions if region[0].overlaps(detection)), None)
                if overlapping is None:
                    regions.append([detection])
                else:
                    overlapping.append(detection)

            results = []
            crops = [region[0].crop(image) for region in regions]
            for region, crop, reading in zip(regions, crops, self.read_text(crops)):
                crop, reading = self.read_primary(image, region[0], crop, reading)
                needs_review = not reading.number
                close_plate = camera and crop.width >= image.width * 0.35
                high_conf_valid = bool(reading.number) and reading.confidence >= 0.90
                if not high_conf_valid and (second_pass or needs_review or close_plate):
                    crop, reading, needs_review = self.compare_reads(image, region, crop, reading)
                if reading.number:
                    result = self.format_result(crop, region[0].score, reading, needs_review)
                    x1, y1, x2, y2 = region[0].bounds
                    result["bounds"] = [x1 / image.width, y1 / image.height, x2 / image.width, y2 / image.height]
                    if camera:
                        result["complete"] = True
                    results.append(result)
            return results

    def read_primary(self, image, detection, crop, reading):
        if not reading.number and crop.width / crop.height >= 2.7:
            # A second view with extra margin can recover clipped characters.
            x1, y1, x2, y2 = detection.bounds
            dx, dy = (x2 - x1) * 0.07, (y2 - y1) * 0.12
            expanded = image.crop((
                max(0, math.floor(x1 - dx)), max(0, math.floor(y1 - dy)),
                min(image.width, math.ceil(x2 + dx)), min(image.height, math.ceil(y2 + dy)),
            ))
            retry = self.read_text([expanded])[0]
            if retry.number:
                return expanded, retry

        if len(reading.number) < 10 and crop.width / crop.height < 2.7 and crop.height >= 16:
            # Present stacked plates to the single-line reader in reading order.
            split = round(crop.height * 0.43)
            top = crop.crop((round(crop.width * 0.07), 0, crop.width, split))
            bottom = crop.crop((round(crop.width * 0.12), split, round(crop.width * 0.93), crop.height))
            stacked = self.read_text([join_rows(top, bottom)])[0]
            if len(stacked.number) >= max(9, len(reading.number)):
                return crop, stacked
        return crop, reading

    def compare_reads(self, image, region, crop, reading):
        reads = [(reading, crop)]
        views = []
        originals = []
        for index, detection in enumerate(region[:3]):
            source = detection.crop(image)
            options = list(alternate_views(source))
            if index:
                options.insert(0, source)
            views.extend(view.convert("RGB") for view in options)
            originals.extend([source] * len(options))

        reads.extend(zip(self.read_text(views), originals))
        votes = Counter(candidate.number for candidate, _ in reads if candidate.number)
        if not votes:
            return crop, reading, True

        ranked = votes.most_common(2)
        best, count = ranked[0]
        needs_review = count < 2 or (len(ranked) > 1 and count <= ranked[1][1] + 1)
        matches = [(candidate, source) for candidate, source in reads if candidate.number == best]
        # Competing valid readings reduce confidence in the chosen number.
        confidence = sum(candidate.confidence for candidate, _ in matches) / sum(votes.values())
        return matches[0][1], OCRReading(best, confidence), needs_review

    def format_result(self, crop, score, reading, needs_review):
        with io.BytesIO() as thumbnail:
            if crop.width > 1400 or crop.height > 600:
                display_crop = crop.copy()
                display_crop.thumbnail((1400, 600), Image.Resampling.BILINEAR)
            else:
                display_crop = crop
            display_crop.save(thumbnail, format="JPEG", quality=92)
            encoded = base64.b64encode(thumbnail.getvalue()).decode("ascii")

        return {
            "number": reading.number,
            "confidence": round(reading.confidence * 100),
            "recognized_format": True,
            "needs_review": needs_review,
            "detection_score": round(score, 3),
            "crop": f"data:image/jpeg;base64,{encoded}",
        }
