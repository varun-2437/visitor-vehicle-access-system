"""Local upload UI for reading Indian vehicle number plates."""
import io
import os
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from uuid import UUID

from flask import Flask, abort, jsonify, render_template, request, send_file
from PIL import Image, ImageOps, UnidentifiedImageError
from PIL.Image import open as open_upload_image
from werkzeug.exceptions import RequestEntityTooLarge

from plate_store import connect, decode_crop, save_reads
from reader import ModelsUnavailable, PlateReader, normalize_registration

app = Flask(__name__, static_folder="static", static_url_path="/static")
MAX_IMAGE_SIZE = 15 * 1024 * 1024
Image.MAX_IMAGE_PIXELS = 24_000_000
app.config["MAX_CONTENT_LENGTH"] = MAX_IMAGE_SIZE + 64 * 1024
app.config["PLATE_DATABASE"] = Path(app.instance_path) / "plates.sqlite3"
reader = PlateReader()
_save_pool = ThreadPoolExecutor(max_workers=1)


@app.after_request
def add_cors_headers(response):
    response.headers["Access-Control-Allow-Origin"] = "*"
    response.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    response.headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization"
    return response
HISTORY_SORTS = {
    "newest": ("Newest first", "id DESC"),
    "confidence-high": ("Highest confidence", "confidence DESC, id DESC"),
    "confidence-low": ("Lowest confidence", "confidence ASC, id DESC"),
}


@app.get("/")
def index():
    return app.send_static_file("index.html")


@app.get("/history")
def history():
    page = request.args.get("page", 1, type=int)
    if not 1 <= page <= 1_000_000:
        abort(404)
    sort = request.args.get("sort", "newest")
    if sort not in HISTORY_SORTS:
        sort = "newest"
    order_by = HISTORY_SORTS[sort][1]
    with connect(app.config["PLATE_DATABASE"]) as database:
        records = database.execute(f"""
            SELECT id, tag, confidence, source, created_at FROM plate_reads
            ORDER BY {order_by} LIMIT 25 OFFSET ?
        """, ((page - 1) * 24,)).fetchall()
    return render_template(
        "history.html", records=records[:24], page=page, has_more=len(records) > 24,
        sort=sort, sort_options=HISTORY_SORTS,
    )


@app.get("/history/<int:record_id>/crop")
def history_crop(record_id):
    with connect(app.config["PLATE_DATABASE"]) as database:
        record = database.execute("SELECT crop FROM plate_reads WHERE id = ?", (record_id,)).fetchone()
    if record is None:
        abort(404)
    response = send_file(io.BytesIO(record["crop"]), mimetype="image/jpeg")
    response.cache_control.private = True
    response.cache_control.max_age = 86400
    response.cache_control.immutable = True
    return response


@app.post("/api/camera-captures")
def save_camera_capture():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify(error="Send a confirmed camera result."), 400
    number, confidence, crop = (data.get(field) for field in ("number", "confidence", "crop"))
    if (not isinstance(number, str) or not number or normalize_registration(number) != number
            or type(confidence) is not int or not 0 <= confidence <= 100
            or not isinstance(crop, str) or len(crop) > 2_000_000):
        return jsonify(error="Invalid camera result."), 400
    try:
        capture_id = str(UUID(str(data.get("capture_id"))))
        with open_upload_image(io.BytesIO(decode_crop(crop)), formats=("JPEG",)) as image:
            if image.width > 1400 or image.height > 600:
                raise ValueError("Plate crop exceeds the supported dimensions.")
            image.load()
    except (ValueError, OSError, Image.DecompressionBombError):
        return jsonify(error="Invalid camera crop or capture ID."), 400
    try:
        save_reads(app.config["PLATE_DATABASE"], [data], "camera", capture_id)
    except (sqlite3.Error, OSError):
        app.logger.exception("Could not store camera result")
        return jsonify(error="Could not save the camera result to history."), 500
    return jsonify(saved=True)


@app.errorhandler(RequestEntityTooLarge)
def upload_too_large(_error):
    return jsonify(error="Choose a photo no larger than 15 MB."), 413


@app.post("/api/read")
def read_plate():
    return read_response(numbers_only=False)


@app.post("/api/v1/plates")
def read_registration_numbers():
    return read_response(numbers_only=True)


def read_response(*, numbers_only):
    photos = request.files.getlist("photo")
    if not photos or not photos[0].filename:
        return jsonify(error="Choose a vehicle photo first."), 400
    if len(photos) != 1:
        return jsonify(error="Send one photo per request."), 400
    mode = request.form.get("mode", "photo")
    if mode not in ("photo", "camera"):
        return jsonify(error="Mode must be photo or camera."), 400
    upload = photos[0]

    upload.stream.seek(0, 2)
    if upload.stream.tell() > MAX_IMAGE_SIZE:
        raise RequestEntityTooLarge()
    upload.stream.seek(0)
    try:
        # Keep Pillow's decoder even after Ultralytics patches Image.open to try HEIF.
        with open_upload_image(upload.stream, formats=("JPEG", "PNG", "WEBP")) as original:
            if original.width * original.height > Image.MAX_IMAGE_PIXELS:
                return jsonify(error="Choose a photo with 24 megapixels or fewer."), 413
            exif_orient = original.getexif().get(274, 1) if hasattr(original, "getexif") else 1
            oriented = ImageOps.exif_transpose(original) if exif_orient and exif_orient != 1 else original
            image = oriented if oriented.mode == "RGB" else oriented.convert("RGB")
    except Image.DecompressionBombError:
        return jsonify(error="Choose a photo with 24 megapixels or fewer."), 413
    except (UnidentifiedImageError, OSError, ValueError):
        return jsonify(error="This photo could not be opened. Choose a JPG, PNG, or WebP image."), 400

    try:
        plates = reader.predict(image, camera=mode == "camera")
        if numbers_only and plates:
            db_path = app.config["PLATE_DATABASE"]
            _save_pool.submit(save_reads, db_path, plates, mode)
        elif mode == "photo":
            save_reads(app.config["PLATE_DATABASE"], plates, mode)
        if numbers_only:
            confidence = {}
            for plate in plates:
                number = plate["number"]
                confidence[number] = max(confidence.get(number, 0), plate["confidence"])
            return jsonify(plates=list(confidence), confidence=confidence)
        return jsonify(plates=plates)
    except ModelsUnavailable as error:
        return jsonify(error=str(error)), 503
    except (sqlite3.Error, OSError):
        app.logger.exception("Could not store plate results")
        return jsonify(error="Could not save the plate results to history."), 500
    except Exception:
        app.logger.exception("Plate inference failed")
        return jsonify(error="The reader could not process this photo. Try again or check the app log."), 500


if __name__ == "__main__":
    if os.getenv("PLATE_READER_WARMUP", "1") != "0":
        try:
            reader.warmup()
        except Exception as _warmup_err:
            app.logger.warning("Model warmup skipped: %s", _warmup_err)
    app.run(host=os.getenv("PLATE_READER_HOST", "127.0.0.1"), port=int(os.getenv("PORT", "7860")))
