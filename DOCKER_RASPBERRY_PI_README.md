# Running VVAS on Raspberry Pi 4 with Docker

`frontend/Dockerfile` uses multi-arch images (`node:20-alpine` → `nginx:alpine`) that run natively on **Raspberry Pi 4 (64-bit Raspberry Pi OS / Ubuntu ARM64)**.

All authentication, passes, QR verification, GateCam QR → Guard approval, RFID registry, logs, and stats connect **directly to Supabase** — no local backend or local database container is required.

---

## 1. Install Docker on Raspberry Pi 4
```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER
newgrp docker
```

## 2. Clone & Start the Frontend Container
```bash
git clone https://github.com/varun-2437/visitor-vehicle-access-system.git
cd visitor-vehicle-access-system
docker compose up -d --build
```

## 3. Access Web Dashboard
Find your Pi's IP with `hostname -I`:
- **Web Dashboard**: `http://<RASPBERRY_PI_IP>:3000`

## 4. Useful Commands
```bash
docker compose ps          # Check running container
docker compose logs -f     # View live logs
docker compose down        # Stop container
```
