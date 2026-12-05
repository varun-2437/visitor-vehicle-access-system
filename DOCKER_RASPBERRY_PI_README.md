# Running VVAS on Raspberry Pi 4 with Docker

Both `frontend/Dockerfile` and `backend/Dockerfile` use multi-arch images (`node:20-alpine`, `nginx:alpine`, `python:3.11-slim`) that run natively on **Raspberry Pi 4 (64-bit Raspberry Pi OS / Ubuntu ARM64)**.

---

## 1. Install Docker & Docker Compose on Raspberry Pi 4
```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER
newgrp docker
```

## 2. Build & Start All Services
From the root of `visitor-vehicle-access-system`:
```bash
docker compose up -d --build
```

## 3. Access Your Services
- **Web Dashboard**: `http://<RASPBERRY_PI_IP>:3000`
- **Backend / ANPR Relay API**: `http://<RASPBERRY_PI_IP>:8000`

> **Tip for Option A (GateCam & Pico W):**
> - Enter `http://<RASPBERRY_PI_IP>:8000/` in the Android GateCam **ANPR Camera Server IP** setting.
> - Set `ANPR_BACKEND_URL = "http://<RASPBERRY_PI_IP>:8000"` in `hardware_pico/config.py`.
> - All database auth, passes, QR scans, and RFID tags still sync directly with **Supabase**.

## 4. Useful Commands
```bash
docker compose ps          # Check running containers
docker compose logs -f     # View live logs
docker compose down        # Stop containers
```
