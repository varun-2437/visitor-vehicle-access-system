"""Download the pretrained detector and OCR files into models/."""
import hashlib
from pathlib import Path
from shutil import copyfileobj
from tempfile import NamedTemporaryFile
from urllib.request import urlopen

from huggingface_hub import snapshot_download

MODEL_DIR = Path(__file__).resolve().parent / "models"
DETECTOR_PATH = MODEL_DIR / "license-plate-finetune-v1l.pt"
DETECTOR_URL = (
    "https://raw.githubusercontent.com/shivu0070/alpr-plate-reader/"
    "25f39ac345e795068f46db5b52b6ff8455662541/models/license-plate-finetune-v1l.pt"
)
DETECTOR_SHA256 = "f3d25e066e4ff41c64c2bcbf4fd35fa85abaad5a37769b61c804de8f3291ff2c"


def verified_detector(path):
    if not path.is_file():
        return False
    h = hashlib.sha256()
    with path.open("rb") as weights:
        for chunk in iter(lambda: weights.read(65536), b""):
            h.update(chunk)
    return h.hexdigest() == DETECTOR_SHA256


def download_detector():
    if verified_detector(DETECTOR_PATH):
        return

    with NamedTemporaryFile(dir=MODEL_DIR, delete=False) as target:
        partial = Path(target.name)
        try:
            with urlopen(DETECTOR_URL, timeout=60) as response:
                copyfileobj(response, target)
            target.close()
            if not verified_detector(partial):
                raise RuntimeError("The downloaded plate detector did not match its expected checksum.")
            partial.replace(DETECTOR_PATH)
        finally:
            partial.unlink(missing_ok=True)


if __name__ == "__main__":
    MODEL_DIR.mkdir(exist_ok=True)
    download_detector()
    snapshot_download(
        "subash1652007/indian-plate-ocr",
        revision="82232c6220919c8c60d148ad74eb13dbea37e260",
        allow_patterns=["trocr_plate/*"],
        local_dir=MODEL_DIR,
    )
    print(f"Model files ready in {MODEL_DIR}")
