# VVAS Quick-Start Commands

Open one terminal tab per service and run the commands below.

## 1. Plate Reader (`:7860`) + Permanent Cloudflare Tunnel — Mac
```bash
(cd "/Users/murugeshvarun/Downloads/sem 5/23CCE381 - Open Lab I/visitor-vehicle-access-system/plate-reader" && cloudflared tunnel run --url http://127.0.0.1:7860 vvas-anpr & TUNNEL_PID=$!; trap "kill $TUNNEL_PID 2>/dev/null" EXIT INT TERM; "/Users/murugeshvarun/Documents/ChatGPT/no. plate/.venv/bin/python" app.py)
```
> **Note:** This single command starts both the local ANPR model (`http://127.0.0.1:7860`) and the permanent Cloudflare named tunnel `vvas-anpr` (`https://anpr.fluffywoofminion.shop`), which is already configured as `PLATE_READER_URL` on Railway. Pressing `Ctrl+C` cleanly stops both. The URL never changes between restarts.

## 2. Backend (`:8000`) — Mac
```bash
cd "/Users/murugeshvarun/Downloads/sem 5/23CCE381 - Open Lab I/visitor-vehicle-access-system/backend"
uvicorn main:app --host 0.0.0.0 --port 8000
```

## 3. Frontend (`:5173`) — Mac
```bash
cd "/Users/murugeshvarun/Downloads/sem 5/23CCE381 - Open Lab I/visitor-vehicle-access-system/frontend"
npm run dev -- --host --port 5173
```

## 4. Hardware Bridge (Pico RFID + Ultrasonic) — Mac
```bash
cd "/Users/murugeshvarun/Downloads/sem 5/23CCE381 - Open Lab I/visitor-vehicle-access-system/hardware_pico"
python3 rfid_ultrasonic_bridge.py "$(ls /dev/cu.usbmodem* | head -n 1)"
```
> **Note:** Before running the bridge above, open [rfid_ultrasonic_pico.py](hardware_pico/rfid_ultrasonic_pico.py) in **Thonny**, save/run it on the **Raspberry Pi Pico** (as `main.py` or Run), and then **close Thonny** so the USB serial port is free for the bridge.

*(If running on Raspberry Pi 4 instead: `cd ~/vvas_hardware && python3 pi_bridge.py`)*

---

Once running, open **http://localhost:5173** in your browser.
