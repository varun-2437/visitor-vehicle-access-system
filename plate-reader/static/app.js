const form = document.querySelector("#upload-form");
const input = document.querySelector("#photo");
const dropZone = document.querySelector("#drop-zone");
const uploadContent = document.querySelector("#upload-content");
const previews = document.querySelector("#previews");
const fileDetails = document.querySelector("#file-details");
const selectionCount = document.querySelector("#selection-count");
const readButton = document.querySelector("#read");
const readLabel = document.querySelector("#read-label");
const arrow = readButton.querySelector(".arrow");
const fileButtons = [document.querySelector("#browse"), document.querySelector("#replace")];
const status = document.querySelector("#status");
const batchSummary = document.querySelector("#batch-summary");
const emptyResult = document.querySelector("#empty-result");
const resultState = document.querySelector("#result-state");
const resultDetail = document.querySelector("#result-detail");
const results = document.querySelector("#results");
const photoTemplate = document.querySelector("#photo-template");
const plateTemplate = document.querySelector("#plate-template");
const maxSize = 15 * 1024 * 1024;
const supportedTypes = ["image/jpeg", "image/png", "image/webp"];

let photos = [];
let previewURLs = [];
let reading = false;

function setSummary(message) {
  batchSummary.textContent = message;
  batchSummary.hidden = !message;
  status.textContent = message;
}

function showEmptyState(title, detail) {
  results.replaceChildren();
  setSummary("");
  emptyResult.hidden = false;
  resultState.textContent = title;
  resultDetail.textContent = detail;
}

export function countLabel(count, noun) {
  return count + " " + noun + (count === 1 ? "" : "s");
}

function photoError(file) {
  if (!/\.(jpe?g|png|webp)$/i.test(file.name) && !supportedTypes.includes(file.type)) {
    return "Choose a JPG, PNG or WebP photo.";
  }
  if (file.size > maxSize) {
    return "Choose a photo no larger than 15 MB.";
  }
  return "";
}

function showPreviews() {
  previewURLs.forEach((url) => URL.revokeObjectURL(url));
  previewURLs = [];
  previews.replaceChildren();
  previews.classList.toggle("is-batch", photos.length > 1);

  for (const {file, error} of photos) {
    const card = document.createElement("figure");
    card.className = "preview-card";
    if (!error) {
      const image = document.createElement("img");
      const url = URL.createObjectURL(file);
      previewURLs.push(url);
      image.alt = "";
      image.loading = "lazy";
      image.addEventListener("error", () => image.remove(), {once: true});
      image.src = url;
      card.append(image);
    }
    const caption = document.createElement("figcaption");
    caption.textContent = file.name;
    card.append(caption);
    previews.append(card);
  }
}

function loadPhotos(files) {
  if (reading || !files.length) return;

  photos = Array.from(files, (file) => ({file, error: photoError(file)}));
  showPreviews();
  previews.hidden = false;
  dropZone.classList.add("has-photo");
  uploadContent.hidden = true;
  fileDetails.hidden = false;
  selectionCount.textContent = countLabel(photos.length, "photo") + " selected";
  readButton.disabled = false;
  showEmptyState("Ready to read", "Select Read plates to process the selected photos.");
  status.textContent = selectionCount.textContent + ".";
  readButton.focus();
}

export function renderPlate(plate, announcement = status) {
  const fragment = plateTemplate.content.cloneNode(true);
  fragment.querySelector("img").src = plate.crop;
  fragment.querySelector(".plate-number").textContent = plate.number;
  fragment.querySelector(".plate-confidence").textContent = "Confidence " + plate.confidence + "/100";
  fragment.querySelector(".review").hidden = !plate.needs_review;

  const copy = fragment.querySelector(".copy");
  copy.hidden = !navigator.clipboard;
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(plate.number);
      announcement.textContent = "Registration number copied.";
      copy.textContent = "Copied";
      window.setTimeout(() => { copy.textContent = "Copy"; }, 2000);
    } catch {
      announcement.textContent = "Copy failed. You can select the registration number and copy it manually.";
      copy.textContent = "Copy failed";
    }
  });
  return fragment;
}

export async function markPlates(file, plates) {
  const photo = await createImageBitmap(file, {imageOrientation: "from-image"});
  const scale = Math.min(1, 1600 / Math.max(photo.width, photo.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(photo.width * scale);
  canvas.height = Math.round(photo.height * scale);
  const context = canvas.getContext("2d");
  context.drawImage(photo, 0, 0, canvas.width, canvas.height);
  photo.close();

  const fontSize = Math.max(14, Math.round(canvas.width / 65));
  const padding = Math.ceil(fontSize / 4);
  context.font = "bold " + fontSize + "px sans-serif";
  context.textBaseline = "top";
  context.lineWidth = Math.max(2, Math.round(fontSize / 6));
  context.strokeStyle = "#35f44b";
  for (const {bounds, number} of plates) {
    if (!bounds || !number) continue;
    const [x1, y1, x2, y2] = bounds.map((coordinate, index) => coordinate * (index % 2 ? canvas.height : canvas.width));
    context.strokeRect(x1, y1, x2 - x1, y2 - y1);
    const width = Math.min(canvas.width, Math.ceil(context.measureText(number).width) + padding * 2);
    const height = fontSize + padding * 2;
    const x = Math.max(0, Math.min(x1, canvas.width - width));
    const y = y1 >= height ? y1 - height : Math.min(y2, canvas.height - height);
    context.fillStyle = "#142017";
    context.fillRect(x, y, width, height);
    context.fillStyle = "#35f44b";
    context.fillText(number, x + padding, y + padding, Math.max(1, width - padding * 2));
  }
  return canvas.toDataURL("image/jpeg", 0.91);
}

async function renderPhotoResult(file, {plates, error}) {
  const fragment = photoTemplate.content.cloneNode(true);
  fragment.querySelector("h3").textContent = file.name;
  if (plates.length) {
    fragment.querySelector(".plates").append(...plates.map((plate) => renderPlate(plate)));
    if (plates.some((plate) => plate.bounds)) {
      const annotated = fragment.querySelector(".annotated-photo");
      try {
        annotated.src = await markPlates(file, plates);
        annotated.hidden = false;
      } catch (error) {
        console.warn("Could not annotate the vehicle photo", error);
      }
    }
  } else {
    const note = fragment.querySelector(".photo-note");
    note.textContent = error || "No valid registration read from this photo.";
    note.classList.toggle("error", Boolean(error));
    note.hidden = false;
  }
  emptyResult.hidden = true;
  results.append(fragment);
}

async function readPhoto(photo) {
  if (photo.error) return {plates: [], error: photo.error};
  return postPhoto(photo.file);
}

export async function postPhoto(file, {camera = false, signal} = {}) {
  const data = new FormData();
  data.append("photo", file, camera ? "camera-frame.jpg" : file.name);
  if (camera) data.append("mode", "camera");
  try {
    const response = await fetch("/api/read", {method: "POST", body: data, signal});
    const result = await response.json().catch(() => null);
    if (response.ok && Array.isArray(result?.plates)) return {plates: result.plates};
    return {plates: [], error: result?.error || "The photo could not be processed."};
  } catch {
    return {plates: [], error: "Could not reach the reader. Check that the local app is running."};
  }
}

fileButtons.forEach((button) => button.addEventListener("click", () => input.click()));
input.addEventListener("change", () => {
  loadPhotos(input.files);
  input.value = "";
});

dropZone.addEventListener("dragover", (event) => {
  event.preventDefault();
  event.dataTransfer.dropEffect = reading ? "none" : "copy";
  if (!reading) dropZone.classList.add("is-dragging");
});
dropZone.addEventListener("dragleave", (event) => {
  if (!dropZone.contains(event.relatedTarget)) dropZone.classList.remove("is-dragging");
});
dropZone.addEventListener("drop", (event) => {
  event.preventDefault();
  dropZone.classList.remove("is-dragging");
  loadPhotos(event.dataTransfer.files);
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!photos.length || reading) return;

  reading = true;
  readButton.disabled = true;
  fileButtons.forEach((button) => { button.disabled = true; });
  readLabel.textContent = "Reading…";
  arrow.hidden = true;
  showEmptyState("Reading photos", "The first photo may take a little longer while the models load.");

  let platesFound = 0;
  let failedPhotos = 0;
  try {
    for (const [index, photo] of photos.entries()) {
      setSummary("Reading photo " + (index + 1) + " of " + photos.length + "…");
      const result = await readPhoto(photo);
      await renderPhotoResult(photo.file, result);
      platesFound += result.plates.length;
      if (result.error) failedPhotos++;
    }
    const summary = [countLabel(platesFound, "plate") + " found", countLabel(photos.length, "photo") + " checked"];
    if (failedPhotos) summary.push(countLabel(failedPhotos, "photo") + " could not be processed");
    setSummary(summary.join(" · "));
  } finally {
    reading = false;
    readButton.disabled = false;
    fileButtons.forEach((button) => { button.disabled = false; });
    readLabel.textContent = "Read plates";
    arrow.hidden = false;
  }
});
