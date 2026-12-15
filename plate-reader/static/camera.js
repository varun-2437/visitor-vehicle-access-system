import {markPlates, postPhoto, renderPlate} from "./app.js";

const photosMode = document.querySelector("#photos-mode");
const cameraMode = document.querySelector("#camera-mode");
const photosWorkspace = document.querySelector("#photos-workspace");
const cameraWorkspace = document.querySelector("#camera-workspace");
const video = document.querySelector("#camera-video");
const placeholder = document.querySelector("#camera-placeholder");
const toggle = document.querySelector("#camera-toggle");
const status = document.querySelector("#camera-status");
const announcement = document.querySelector("#camera-announcement");
const results = document.querySelector("#camera-results");
const emptyResult = document.querySelector("#camera-empty");
const captureTemplate = document.querySelector("#camera-template");
const speechOption = document.querySelector("#speech-option");
const speakPlates = document.querySelector("#speak-plates");
const speech = window.speechSynthesis;
const canvas = document.createElement("canvas");
const context = canvas.getContext("2d", {alpha: false});
const maxFrameSide = 1280;
const frameDelay = 180;
const retainedCaptures = 5;
const snapshotURLs = new Map();

let activeRun;
let speechVoice;

function updateSpeechVoice() {
  const voices = speech?.getVoices().filter((voice) => voice.localService && /^en(?:-|$)/i.test(voice.lang)) ?? [];
  speechVoice = voices.find((voice) => voice.lang.toLowerCase() === "en-in") ?? voices[0];
  speechOption.hidden = !speechVoice || typeof SpeechSynthesisUtterance !== "function";
}

updateSpeechVoice();
speech?.addEventListener("voiceschanged", updateSpeechVoice);

function updateStatus(message, error = false) {
  if (status.textContent !== message) status.textContent = message;
  status.classList.toggle("camera-error", error);
}

function stopCamera(message = "Camera stopped.", error = false) {
  const run = activeRun;
  if (!run) return;

  activeRun = undefined;
  window.clearTimeout(run.timer);
  if (run.videoCallback !== undefined) video.cancelVideoFrameCallback(run.videoCallback);
  run.controller.abort();
  run.stream?.getTracks().forEach((track) => track.stop());
  if (run.spoke) speech.cancel();
  video.srcObject = null;
  video.hidden = true;
  placeholder.hidden = false;
  toggle.textContent = "Start camera";
  updateStatus(message, error);
}

function chooseMode(camera) {
  cameraMode.setAttribute("aria-pressed", String(camera));
  photosMode.setAttribute("aria-pressed", String(!camera));
  photosWorkspace.hidden = camera;
  cameraWorkspace.hidden = !camera;
  if (!camera) stopCamera();
}

photosMode.addEventListener("click", () => chooseMode(false));
cameraMode.addEventListener("click", () => chooseMode(true));

function clearCaptures() {
  for (const url of snapshotURLs.values()) URL.revokeObjectURL(url);
  snapshotURLs.clear();
  results.replaceChildren();
  emptyResult.hidden = false;
  announcement.textContent = "";
}

function openError(error) {
  switch (error.name) {
    case "NotAllowedError":
    case "SecurityError":
      return "Camera access was blocked. Allow it in your browser, or open this page in a browser that supports cameras.";
    case "NotFoundError":
      return "No camera was found. Connect a camera and try again.";
    case "NotReadableError":
      return "Could not open the camera. Close any other app using it and try again.";
    default:
      return "Could not start the camera. Check your browser’s camera permissions and try again.";
  }
}

async function startCamera() {
  if (!navigator.mediaDevices?.getUserMedia || !context) {
    updateStatus("Camera access requires a supported browser on localhost or HTTPS.", true);
    return;
  }

  const run = {controller: new AbortController(), tracks: [], captured: new Set(), frame: 0};
  activeRun = run;
  toggle.textContent = "Cancel camera";
  updateStatus("Waiting for camera permission…");

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {facingMode: {ideal: "environment"}, width: {ideal: 1280}, height: {ideal: 720}},
    });
    if (activeRun !== run) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }

    run.stream = stream;
    stream.getVideoTracks().forEach((track) => {
      track.addEventListener("ended", () => {
        if (activeRun === run) stopCamera("The camera disconnected. Start it again to continue.", true);
      }, {once: true});
    });
    video.srcObject = stream;
    video.hidden = false;
    placeholder.hidden = true;
    await video.play();
    if (activeRun !== run) return;

    clearCaptures();
    toggle.textContent = "Stop camera";
    updateStatus("Looking for a number plate…");
    scheduleFrame(run);
  } catch (error) {
    if (activeRun === run) stopCamera(openError(error), true);
  }
}

toggle.addEventListener("click", () => {
  if (activeRun) stopCamera();
  else startCamera();
});
window.addEventListener("pagehide", () => {
  stopCamera();
  clearCaptures();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden && activeRun?.stream) stopCamera();
});

function scheduleFrame(run) {
  run.timer = window.setTimeout(() => {
    if (activeRun !== run) return;
    if (video.requestVideoFrameCallback) {
      run.videoCallback = video.requestVideoFrameCallback((_now, frame) => {
        run.videoCallback = undefined;
        inspectFrame(run, frame.mediaTime);
      });
    } else {
      inspectFrame(run, video.currentTime);
    }
  }, frameDelay);
}

function captureFrame() {
  const scale = Math.min(1, maxFrameSide / Math.max(video.videoWidth, video.videoHeight));
  const width = Math.round(video.videoWidth * scale);
  const height = Math.round(video.videoHeight * scale);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  context.drawImage(video, 0, 0, width, height);
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.90));
}

async function inspectFrame(run, frameTime) {
  try {
    if (activeRun !== run || video.readyState < 2 || !video.videoWidth || frameTime === run.lastTime) return;
    run.lastTime = frameTime;
    const capturedAt = new Date();
    const blob = await captureFrame();
    if (activeRun !== run) return;
    if (!blob) {
      stopCamera("Could not capture a camera frame. Restart the camera and try again.", true);
      return;
    }

    const result = await postPhoto(blob, {camera: true, signal: run.controller.signal});
    if (activeRun !== run) return;
    if (result.error) {
      stopCamera(result.error, true);
      return;
    }
    inspectPlates(run, result.plates, blob, capturedAt);
  } catch {
    if (activeRun === run) stopCamera("Could not read the live camera. Restart it to try again.", true);
  } finally {
    if (activeRun === run) scheduleFrame(run);
  }
}

function overlap(first, second) {
  const [ax1, ay1, ax2, ay2] = first;
  const [bx1, by1, bx2, by2] = second;
  const width = Math.max(0, Math.min(ax2, bx2) - Math.max(ax1, bx1));
  const height = Math.max(0, Math.min(ay2, by2) - Math.max(ay1, by1));
  const shared = width * height;
  const union = (ax2 - ax1) * (ay2 - ay1) + (bx2 - bx1) * (by2 - by1) - shared;
  return union ? shared / union : 0;
}

function closestTrack(tracks, used, bounds, key) {
  let best;
  let bestScore = 0.18;
  for (const track of tracks) {
    if (used.has(track)) continue;

    let score = overlap(track.bounds, bounds);
    // A matching registration can link a plate that moved between samples.
    if (key && track.observations.some((reading) => reading.key === key)) score += 1;
    if (score > bestScore) {
      best = track;
      bestScore = score;
    }
  }
  return best;
}

function inspectPlates(run, plates, blob, capturedAt) {
  run.frame++;
  run.tracks = run.tracks.filter((track) => run.frame - track.lastSeen < 3);
  for (const track of run.tracks) {
    track.observations = track.observations.filter((item) => run.frame - item.frame < 3);
  }

  const seenTracks = new Set();
  const confirmed = [];
  let waiting = false;
  for (const plate of plates) {
    if (!plate.bounds) continue;
    const key = plate.number;
    let track = closestTrack(run.tracks, seenTracks, plate.bounds, key);
    if (!track) {
      track = {observations: []};
      run.tracks.push(track);
    }

    seenTracks.add(track);
    track.bounds = plate.bounds;
    track.lastSeen = run.frame;
    const reading = {key, plate, blob, capturedAt, frame: run.frame};
    track.observations.push(reading);
    const matches = track.observations.filter((item) => item.key === key);
    const confident = matches.filter((item) => !item.plate.needs_review);
    if (matches.length >= 2 && (confident.length || matches.length === 3)) {
      track.confirmed = key;
      if (!run.captured.has(key)) {
        run.captured.add(key);
        const candidates = confident.length ? confident : matches;
        const best = candidates.reduce((first, second) =>
          first.plate.confidence > second.plate.confidence ? first : second
        );
        showCapture(run, best, matches);
        confirmed.push(best.plate.number);
      }
    } else if (track.confirmed !== key) {
      waiting = true;
    }
  }

  if (confirmed.length) {
    announcement.textContent = "Confirmed " + confirmed.join(", ") + ".";
    updateStatus("Plate confirmed. Looking for the next vehicle…");
  } else if (waiting) {
    updateStatus("Checking the plate across frames. Hold the camera steady.");
  } else {
    updateStatus(seenTracks.size ? "Looking for the next vehicle…" : "Looking for a number plate…");
  }
}

function showCapture(run, reading, matches) {
  const fragment = captureTemplate.content.cloneNode(true);
  const card = fragment.querySelector(".camera-result");
  const time = card.querySelector("time");
  time.dateTime = reading.capturedAt.toISOString();
  time.textContent = reading.capturedAt.toLocaleTimeString([], {hour: "numeric", minute: "2-digit", second: "2-digit"});
  const confidence = Math.round(matches.reduce((sum, item) => sum + item.plate.confidence, 0) / matches.length);
  card.querySelector(".capture-meta span").textContent = matches.length + " matching frames";
  card.querySelector(".confirmed-plate").append(renderPlate({...reading.plate, confidence}, announcement));
  const capture = {capture_id: crypto.randomUUID(), number: reading.plate.number, confidence, crop: reading.plate.crop};
  fetch("/api/camera-captures", {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify(capture),
  }).then((response) => {
    if (!response.ok) throw new Error("Camera capture could not be saved.");
  }).catch(() => {
    const message = card.querySelector(".save-status");
    message.textContent = "This result could not be saved to history.";
    message.hidden = false;
  });

  const url = URL.createObjectURL(reading.blob);
  snapshotURLs.set(card, url);
  const snapshot = card.querySelector(".camera-snapshot img");
  snapshot.src = url;
  markPlates(reading.blob, [reading.plate]).then((marked) => {
    if (snapshotURLs.get(card) !== url) return;
    snapshot.src = marked;
    URL.revokeObjectURL(url);
    snapshotURLs.delete(card);
  }).catch((error) => console.warn("Could not annotate the camera snapshot", error));
  results.prepend(fragment);
  emptyResult.hidden = true;

  if (results.children.length > retainedCaptures) {
    const oldest = results.lastElementChild;
    if (snapshotURLs.has(oldest)) URL.revokeObjectURL(snapshotURLs.get(oldest));
    snapshotURLs.delete(oldest);
    oldest.remove();
  }

  if (!speechOption.hidden && speakPlates.checked) {
    const phrase = new SpeechSynthesisUtterance([...reading.key].join(" "));
    phrase.voice = speechVoice;
    phrase.lang = speechVoice.lang;
    speech.speak(phrase);
    run.spoke = true;
  }
}
