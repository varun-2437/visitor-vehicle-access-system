# VVAS Quick-Start Commands (Local Mac & Hardware)

Open one terminal tab per local service when running on your Mac instead of Vercel/EC2.

## 1. Plate Reader (`:7860`) + Cloudflare Tunnel — Mac
```bash
(cd "/Users/murugeshvarun/Downloads/sem 5/23CCE381 - Open Lab I/visitor-vehicle-access-system/plate-reader" && cloudflared tunnel run --url http://127.0.0.1:7860 vvas-anpr & TUNNEL_PID=$!; trap "kill $TUNNEL_PID 2>/dev/null" EXIT INT TERM; "/Users/murugeshvarun/Documents/ChatGPT/no. plate/.venv/bin/python" app.py)
```
> Starts the local YOLO11l + TrOCR reader (`http://127.0.0.1:7860`) and the named Cloudflare tunnel (`https://anpr.fluffywoofminion.shop`). Make sure EC2 `cloudflared` is stopped before running this tunnel on Mac.

## 2. Backend (`:8000`) — Mac
```bash
cd "/Users/murugeshvarun/Downloads/sem 5/23CCE381 - Open Lab I/visitor-vehicle-access-system/backend"
uvicorn main:app --host 0.0.0.0 --port 8000
```
> In **Guard Console → Settings**, pick **Local Mac (LAN)** and enter your Mac IP (e.g. `192.168.1.15`).

## 3. Frontend (`:5173`) — Mac
```bash
cd "/Users/murugeshvarun/Downloads/sem 5/23CCE381 - Open Lab I/visitor-vehicle-access-system/frontend"
npm run dev -- --host --port 5173
```

## 4. Hardware Bridge (Pico RFID + Ultrasonic) — Mac
```bash
cd "/Users/murugeshvarun/Downloads/sem 5/23CCE381 - Open Lab I/visitor-vehicle-access-system/hardware_pico"
python3 rfid_ultrasonic_bridge.py
```
> Save/run [rfid_ultrasonic_pico.py](hardware_pico/rfid_ultrasonic_pico.py) on the **Raspberry Pi Pico** in **Thonny**, then **close Thonny** before starting the bridge. Pass `--local` for `http://127.0.0.1:8000` or `--self-test` to verify connectivity without hardware attached.
