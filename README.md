# Smart Visitor Vehicle Access System (VVAS)

Campus visitor and permanent vehicle access control system combining **ANPR (YOLO11l + TrOCR)**, **QR Gate Passes**, **RFID / Ultrasonic Gate Hardware**, a **React Web Portal**, and a **native Android App**.

---

## Live Deployments & App

- **Web Dashboard (Vercel):** https://visitor-vehicle-access-system.vercel.app
- **Android App (`v1.43.0`):** https://github.com/varun-2437/visitor-vehicle-access-system/raw/main/android/releases/vvas-app-v1.43.0.apk
- **EC2 Backend / ANPR *(when EC2 is running)*:** `https://api.fluffywoofminion.shop` / `https://anpr.fluffywoofminion.shop`
- **ANPR Backup (Hugging Face Space):** https://varun-77-vvas-plate-reader.hf.space

---

## Default Credentials

| Role | Username | Password | Dashboard Route |
| :--- | :--- | :--- | :--- |
| **Admin** | `admin` | `admin123` | `/admin` — Users, API keys, RFID, Permanent Vehicles & Scan Images |
| **Parent** | `varun` | `pass123` | `/parent` — Visitor QR passes (with ANPR scan) & Permanent Vehicle |
| **Faculty** | — | — | `/faculty` — Passes & Permanent Vehicle with RFID fallback |
| **Security Guard** | `guard1` | `pass123` | `/guard` — QR Scanner, ANPR Camera, RFID & Service Settings |

---

## System Architecture

- **Frontend & Serverless Fallback (`frontend/`):** React + Vite on Vercel, plus Vercel Serverless endpoints (`/api/anpr/detect-plate`, `/api/anpr/network-info`, `/api/anpr/service-config`, `/api/anpr/ultrasonic-status`) for `$0/month` 24/7 operation.
- **Database & Shared Settings:** Supabase PostgreSQL (`vvas-campus-access`) storing users, passes, access logs, permanent vehicles, RFID tags, ANPR scan samples, and synced `system_settings`.
- **Backend API (`backend/`):** Python FastAPI + Uvicorn (runs on AWS EC2 `m7i-flex.large` or local Mac for live GateCam streaming & hardware bridge).
- **ANPR Engine (`plate-reader/`):** YOLO11l plate detector + TrOCR character recognition, running locally on EC2 (`127.0.0.1:7860`) with automatic failover to Hugging Face Space.
- **Mobile (`android/`):** Native Kotlin Android client supporting Parent, Student, Faculty, Guard, GateCam, and Admin workflows.
- **Hardware (`hardware_pico/`):** Raspberry Pi Pico + RC522 RFID + ultrasonic sensor + servo gate trigger.

---

## Local Development

```bash
# 1. Backend (:8000)
cd backend && python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt && uvicorn main:app --host 0.0.0.0 --port 8000

# 2. Frontend (:5173)
cd frontend && npm install && npm run dev -- --host --port 5173
```

See [`EC2_RESTART_GUIDE.md`](EC2_RESTART_GUIDE.md) for pausing/starting AWS EC2 and [`RUN_COMMANDS.md`](RUN_COMMANDS.md) for Mac/Pico quick commands.
