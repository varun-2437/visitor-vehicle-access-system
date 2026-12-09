# Integrate the Indian Number Plate Reader

Run the reader as a local HTTP service alongside your project's backend. Send it an image and use the returned registration strings in your pipeline. The reader loads the models once and uses the CPU to process images on the same computer.

## 1. Start the reader

Follow [deployment.md](deployment.md) to create a Python environment in this copy. Once it is set up, run the following from the plate-reader directory.

```sh
.venv/bin/python app.py
```

For a new checkout, use Python 3.12 and install the dependencies and pretrained models first.

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python download_models.py
.venv/bin/python app.py
```

The service listens on `127.0.0.1:7860`. Set `PLATE_READER_URL=http://127.0.0.1:7860/api/v1/plates` in the calling application if you use the examples below. Run the caller on the same machine. For a web application, call the reader from your backend. The first request can take longer while the models load.

## 2. Send one image per request

`POST /api/v1/plates` expects `multipart/form-data`.

| Field | Type | Value |
| --- | --- | --- |
| `photo` | Required file part | JPEG, PNG or WebP image bytes with a filename. Up to 15 MiB and 24 megapixels. |
| `mode` | Optional text part | `photo` uses the full photo pipeline and is the default. `camera` uses a faster detection pass for a still frame. |

Let your HTTP client set the multipart boundary. If your pipeline produces camera frames, encode each frame as JPEG or PNG and submit its bytes as the `photo` part. Send a separate request for each photo or sampled frame.

```sh
curl --fail-with-body -sS \
  -F 'photo=@/full/path/to/car.jpg' \
  http://127.0.0.1:7860/api/v1/plates
```

To send a camera snapshot, add `-F 'mode=camera'` to the command.

## 3. Read the response

A successful request returns HTTP `200` with a JSON object. The `plates` array contains unique registration strings. The `confidence` object gives an integer from 0 to 100 for each registration, keyed by that exact string. If the same string is detected more than once, the API reports its highest score.

Each request that reads a valid plate also records the tag, score, and processed crop in the reader's local SQLite history. This applies to both request modes. The browser's Live camera mode saves after frame agreement.

```json
{"plates":["TN42AE2578","DL3CAW2927"],"confidence":{"TN42AE2578":92,"DL3CAW2927":81}}
```

If no valid registration is read, both fields are empty.

```json
{"plates":[],"confidence":{}}
```

Store the string exactly as returned. It uses uppercase ASCII letters and digits with no spaces or hyphens. Leading zeros remain part of the string. Array position is detection order and can change between frames.

The score estimates OCR confidence from the model's token probabilities. Competing valid readings from alternate crops lower the score. The Live camera UI averages the scores of the frames that agreed. To interpret a score as a real-world accuracy percentage, it would need calibration against labeled examples. [Transformers generation scores](https://huggingface.co/docs/transformers/main_classes/text_generation#transformers.GenerationMixin.compute_transition_scores)

| Accepted pattern | Example |
| --- | --- |
| Known Indian state or union territory code, 1–2 digits, 1–3 series letters, and exactly 4 serial digits | `TN42AE2578`, `DL3CAW2927` |
| Two year digits, `BH`, 4 digits, and 1–2 series letters excluding I and O | `24BH1234A` |

The reader validates each entire OCR result from a detected plate crop. Ordinary text, mixed text such as `PARKING TN42AE2578`, incomplete reads, and unsupported layouts are omitted. The state pattern handles common modern registrations and selected older state codes. Special layouts, such as diplomatic or military registrations, are outside this format. [State codes and registration marks](https://transport.telangana.gov.in/html/registration-statecodes.html) · [Bharat-series registration rules](https://morth.gov.in/sites/default/files/notifications_document/GSR%20594%28E%29%2026%20.08.2021%20BH%20series%20registration%20mark%20Rules_0.pdf#page=4)

Errors return JSON with an `error` field instead of `plates`, for example `{"error":"Send one photo per request."}`.

| HTTP status | Meaning | Caller behavior |
| --- | --- | --- |
| `200` | Processing completed | Handle zero, one, or multiple reads. |
| `400` | Missing, duplicate, corrupt, or unsupported image, or invalid mode | Correct the request or use another image. |
| `413` | Upload or image dimensions exceed the limit | Resize or re-encode the image and try again. |
| `503` | Model files are missing or incomplete | Run `download_models.py` on the reader host. |
| `500` | Inference failed | Check the reader log. Handle transient failures separately from an empty result. |

## 4. Call it from your pipeline

### Python

Install `requests` in the calling project's environment if needed.

```python
import os
from pathlib import Path

import requests

PLATE_READER_URL = os.environ.get(
    "PLATE_READER_URL", "http://127.0.0.1:7860/api/v1/plates"
)


def read_plates(path: str | Path, *, camera: bool = False) -> dict:
    photo = Path(path)
    with photo.open("rb") as image:
        response = requests.post(
            PLATE_READER_URL,
            files={"photo": (photo.name, image)},
            data={"mode": "camera" if camera else "photo"},
            timeout=(3, 60),
        )
    response.raise_for_status()
    return response.json()


result = read_plates("car.jpg")
for plate in result["plates"]:
    print(plate, result["confidence"][plate])
```

For a JPEG already in memory, use `files={"photo": ("frame.jpg", jpeg_bytes, "image/jpeg")}` in the same request.

### Node.js

This example uses the built-in HTTP and multipart APIs in Node.js 22.

```javascript
import { readFile } from "node:fs/promises";
import { basename } from "node:path";

const plateReaderUrl =
  process.env.PLATE_READER_URL ?? "http://127.0.0.1:7860/api/v1/plates";

export async function readPlates(path, { camera = false } = {}) {
  const body = new FormData();
  body.append("photo", new Blob([await readFile(path)]), basename(path));
  body.append("mode", camera ? "camera" : "photo");

  const response = await fetch(plateReaderUrl, {
    method: "POST",
    body,
    signal: AbortSignal.timeout(60_000),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? `Reader error ${response.status}`);
  return result;
}

const result = await readPlates("car.jpg");
for (const plate of result.plates) {
  console.log(plate, result.confidence[plate]);
}
```

### Use the result in a camera pipeline

- For one vehicle per input, use the registration only when the array has one entry. Treat an empty array as an unread image and multiple entries as several candidates.
- For live confirmation, sample up to three separate frames of the same vehicle. Require the same registration in at least two frames. Route disagreements or ambiguous frames to your existing retry or review flow.
- The integration endpoint reads each request independently. The app's Live camera tab already handles tracking and frame agreement in the browser. Use the versioned endpoint for integrations and the browser UI for viewing snapshots and crops.

## 5. Check the integration

Upload a sample with a visible plate, then upload a photo containing ordinary text. Your caller should receive a canonical registration and score for the first and `{"plates":[],"confidence":{}}` for the second. Send an invalid file to confirm that your caller handles an HTTP error separately. The [sample photo expectations](README.md#sample-photos) and [model terms](README.md#models) are in the README.
