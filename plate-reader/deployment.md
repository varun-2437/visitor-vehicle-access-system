# Deploy the plate reader alongside VVAS

The `plate-reader/` folder is a standalone Flask service inside the Visitor Vehicle Access System (VVAS) project. Run it on the same machine as the VVAS FastAPI backend for the setup below. The reader listens on port 7860 and VVAS keeps its existing backend port 8000.

## Set up and run on this Mac

Run from the VVAS project root.

```sh
cd plate-reader
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python app.py
```

Run the first two Python commands once. To start the reader later, run `.venv/bin/python app.py` from `plate-reader/`. Stop it with Ctrl+C.

The local copy includes the detector and TrOCR weights under `models/`. If you move the source without the weights, run `.venv/bin/python download_models.py` after installing dependencies. A dependency install or model download needs internet access. Inference runs on the CPU after setup. Python 3.12 on Apple Silicon is the verified environment for this project. See the [model terms](README.md#models) before deploying it for other uses.

Open [the reader](http://127.0.0.1:7860/) for uploads or camera mode and [Plate History](http://127.0.0.1:7860/history) for saved crops. The copy creates its own `instance/plates.sqlite3` on first use. Its history is separate from visitor passes, gate decisions, and access logs.

## Verify the HTTP service

From `plate-reader/`, use a sample in the parent project.

```sh
curl --fail-with-body -sS \
  -F 'photo=@../data/sample_plates/6.jpeg' \
  http://127.0.0.1:7860/api/v1/plates
```

The expected tag for this sample is `TN42AE2578`. An example response follows. The score can vary with the image and inference environment.

```json
{"plates":["TN42AE2578"],"confidence":{"TN42AE2578":70}}
```

Send one JPEG, PNG or WebP as the multipart file field `photo`. The limit is 15 MiB and 24 megapixels. For a still frame from an existing camera stream, send the optional multipart text field `mode=camera`. Each HTTP request processes one image. The browser's own camera view handles agreement across frames.

- A successful request with no valid plate returns `{"plates":[],"confidence":{}}`.
- A successful request can contain several candidates. When the VVAS flow expects one vehicle, continue only with a single candidate or use the existing review flow.
- Treat HTTP and transport errors separately from a successful response with an empty result. Allow extra time for the first request while the models load.

See [Integration](INTEGRATION.md) for the full API contract, accepted formats, error codes, and client examples.

## Connect it to the VVAS backend

The shared inference function is `run_anpr_inference` in [backend/routes/anpr.py](../backend/routes/anpr.py). It serves the photo upload and remote camera flows. Connect the plate reader at this inference boundary, where image bytes are already available. Leave the existing routes responsible for authentication, visitor-pass matching, and access logging.

If you use the Python adapter below, install `requests` in the VVAS backend environment and add it to that backend's requirements. Set the following in the environment that starts VVAS. A value in a shell only reaches processes launched from that shell.

```sh
export PLATE_READER_URL=http://127.0.0.1:7860/api/v1/plates
```

Use this adapter for the image path of `run_anpr_inference`. Keep the existing manual-input handling in that function. Its callers expect the keys shown below, including confidence on a 0–1 scale. The adapter raises on transport and HTTP failures. Route those exceptions to your backend's existing service-error or fallback flow. If calling the synchronous adapter directly from an async route, run it in the thread pool so inference does not block the event loop.

```python
import os
from time import perf_counter

import requests


def run_plate_reader(image_bytes: bytes, *, camera: bool = False) -> dict:
    started = perf_counter()
    response = requests.post(
        os.environ["PLATE_READER_URL"],
        files={"photo": ("snapshot.jpg", image_bytes)},
        data={"mode": "camera" if camera else "photo"},
        timeout=(3, 60),
    )
    response.raise_for_status()
    result = response.json()
    candidates = result["plates"]
    plate = candidates[0] if len(candidates) == 1 else ""

    return {
        "plate": plate,
        "confidence": result["confidence"][plate] / 100 if plate else 0.0,
        "processing_time_ms": round((perf_counter() - started) * 1000, 2),
        "model_name": "Plate Reader (YOLOv8 and TrOCR)",
        "preview_base64": None,
        "success": bool(plate),
    }
```

The versioned API returns tags and confidence scores. The reader UI and History display the crops. VVAS calls this API from its backend, so browser and Android clients can continue calling their existing VVAS routes. If you later move the backend into a container or to another machine, configure the reader on a backend-reachable private interface and update the URL. In a container, `127.0.0.1` refers to that container. The loopback development command above is for processes on the same host.
