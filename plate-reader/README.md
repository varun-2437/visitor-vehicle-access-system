# Indian Number Plate Reader

Use a live camera or upload one or more JPG, PNG or WebP vehicle photos to see detected plate crops and registration numbers. The app runs on the CPU and keeps processing on your computer.

## Run on this Mac

The model weights are included in this local copy. Follow [deployment.md](deployment.md) to create a Python environment, then start the app from this directory.

```sh
.venv/bin/python app.py
```

Open [the reader](http://127.0.0.1:7860), select several photos in the file picker or drop them together, and select **Read plates**. Results appear in selection order under each photo's filename. The first read takes longer because the models load into memory. Each photo can be up to 15 MB and 24 megapixels.

## Use a live camera

Select **Live camera**, choose **Start camera**, grant browser camera access, and point the camera at a plate. The reader compares the last three sampled frames and confirms a registration when at least two agree. Uncertain reads may need all three to agree. Each confirmed result includes the plate crop and a camera snapshot. Only the five most recent unique captures are shown, and they stay in the page until you restart the camera or leave the page.

Select **Speak confirmed plates** to hear the characters when your browser provides a local English voice. **Stop camera**, returning to uploads, or leaving the browser tab releases the camera. The feature requires a browser that allows camera access on localhost. [Browser camera permission requirements](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)

## Integrate with another project

See the [integration guide](INTEGRATION.md) for service setup, the plate-only API, and Python and Node.js examples.

## Saved plate history

Open **History** in the reader to view saved tags, OCR confidence scores, processed JPEG plate crops, and capture times. The app creates `instance/plates.sqlite3` automatically. Photo uploads and integration API requests save recognized results. The browser's Live camera mode saves a result after frame agreement. The database keeps the cropped plate image.

## Set up a fresh checkout

Use Python 3.12. The setup needs internet access to install the dependencies and download about 290 MB of pretrained weights. Inference runs locally after that.

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python download_models.py
.venv/bin/python app.py
```

## Models

| Stage | Selected checkpoint | Local path |
| --- | --- | --- |
| Detection | Fine-tuned [YOLOv8-Large from shivu0070/alpr-plate-reader](https://github.com/shivu0070/alpr-plate-reader/blob/25f39ac345e795068f46db5b52b6ff8455662541/models/license-plate-finetune-v1l.pt) | `models/license-plate-finetune-v1l.pt` |
| Text recognition | [TrOCR-small fine-tuned on Indian plate crops](https://huggingface.co/subash1652007/indian-plate-ocr) | `models/trocr_plate/` |

On six public Indian vehicle photos, the larger GitHub detector located more plates than the smaller YOLO checkpoint from the Hugging Face model card. With the selected detector and OCR, the app read all six registrations, including a stacked plate. This is a spot check using photos from the detector publisher's repository. The TrOCR publisher also reports a higher exact-match rate than EasyOCR on its own set of held-out plate crops. [Sample photos](https://github.com/shivu0070/alpr-plate-reader/tree/25f39ac345e795068f46db5b52b6ff8455662541/training/datasets/indian_lp_master/sample_images) · [TrOCR evaluation](https://huggingface.co/subash1652007/indian-plate-ocr#evaluation)

The YOLO checkpoint identifies its license as AGPL-3.0. The TrOCR publisher limits its weights to non-commercial research and educational use. [Ultralytics licensing](https://www.ultralytics.com/license) · [TrOCR licensing](https://huggingface.co/subash1652007/indian-plate-ocr#licence)

## Reading the result

The reader retries difficult photos at a higher detection resolution and compares OCR readings from different contrast settings or row layouts. These extra passes can take a few seconds. The app marks uncertain readings and shows the plate crop so you can check the characters.

## Sample photos

The six photos in **Downloads → Indian Number Plate Samples** can be selected together to check batch results. The reader returns uppercase registration strings without spaces. [Original sample photos](https://github.com/shivu0070/alpr-plate-reader/tree/25f39ac345e795068f46db5b52b6ff8455662541/training/datasets/indian_lp_master/sample_images)

| Photo | Expected registration |
| --- | --- |
| 01 - Car close-up.jpg | GJ07BR1336 |
| 02 - Car rear.jpg | MH01BU5207 |
| 03 - Motorcycle two-line plate.jpg | GJ15DS1889 |
| 04 - Distant car.jpg | GJ01KR7799 |
| 05 - Parked car.jpg | TN37CR4019 |
| 06 - Night photo.jpg | DL3CAW2927 |
