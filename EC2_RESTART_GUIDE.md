# EC2 ANPR Server — Pause & Restart Guide

This guide explains how to **Stop (pause)**, **Start (restart)**, and verify your AWS EC2 ANPR server.

| Setting | Value |
| --- | --- |
| **Instance** | `i-0fac13d8767b1bb57` (`VVAS`) |
| **Region** | `ap-southeast-2` (Sydney) |
| **Instance Type** | `t3.small` (port `80`) |
| **Auto-Start Service** | `vvas-plate-reader.service` (`systemd`, starts on boot) |
| **While Stopped (Fallback)** | Railway automatically fails over to `PLATE_READER_FALLBACK_URL` (`https://varun-77-vvas-plate-reader.hf.space`) |

---

## 1. Pausing the EC2 VM (to save credits)

**Option A — Mac Terminal** *(uses your `aws login` session; re-run `aws login` if expired)*:
```bash
aws ec2 stop-instances --instance-ids i-0fac13d8767b1bb57 --region ap-southeast-2
```

**Option B — AWS Console:**
1. Open **AWS Console → EC2 → Instances**.
2. Select **`i-0fac13d8767b1bb57 (VVAS)`**.
3. Click **Instance state → Stop instance**.

> **Note:** Compute billing drops to **$0/hr** while stopped (only the 20 GiB EBS volume stays active). Because `PLATE_READER_FALLBACK_URL` is configured on Railway, ANPR requests automatically fall back to Hugging Face while EC2 is stopped.

---

## 2. Restarting the EC2 VM

**Option A — Mac Terminal (starts VM, waits until running, prints new Public IPv4):**
```bash
aws ec2 start-instances --instance-ids i-0fac13d8767b1bb57 --region ap-southeast-2 && aws ec2 wait instance-running --instance-ids i-0fac13d8767b1bb57 --region ap-southeast-2 && aws ec2 describe-instances --instance-ids i-0fac13d8767b1bb57 --region ap-southeast-2 --query "Reservations[0].Instances[0].PublicIpAddress" --output text
```

**Option B — AWS Console:**
1. In **EC2 → Instances**, select **`i-0fac13d8767b1bb57 (VVAS)`** and click **Instance state → Start instance**.
2. Wait ~30–45 seconds until **Instance state** is **Running**, then copy the **Public IPv4 address**.

No SSH or manual `nohup` command is required — **`vvas-plate-reader.service` starts automatically on boot**. Wait ~15 seconds for Python and the ANPR models to load, then check from your Mac:
```bash
curl -sI -m 10 http://<NEW_PUBLIC_IPV4>/ | head -n 5
```
Expected output starts with `HTTP/1.1 200 OK`.

> **Why the IP changes:** Stopping and starting an EC2 instance assigns a new Public IPv4 unless you attach an Elastic IP (an Elastic IP attached to a *stopped* instance carries a small idle hourly fee, so updating Railway below keeps stopped cost minimal).

---

## 3. Update Railway (if the Public IPv4 changed)

**Option A — Railway Dashboard:**
1. Open **Railway → `visitor-vehicle-access-system` → `production` → Variables**.
2. Update **`PLATE_READER_URL`** to:
   ```text
   http://<NEW_PUBLIC_IPV4>/api/v1/plates
   ```
3. Keep **`PLATE_READER_FALLBACK_URL`** untouched as your Hugging Face Space backup.

**Option B — Mac Terminal (`railway` CLI):**
```bash
railway variable set PLATE_READER_URL=http://<NEW_PUBLIC_IPV4>/api/v1/plates -p e2c73d21-ae85-41d0-a14b-fd0fdb4b9ada -s 1305af09-9d5e-44c4-bcc4-f93f62cbcef7 -e production
```

Wait ~30 seconds for Railway to redeploy, then verify end-to-end:
- **Dashboard:** Open https://visitor-vehicle-access-system.vercel.app → click **`● X/5 Online`** in the top bar → click **`↻ Refresh / Wake`** → confirm **`ANPR Model (YOLO11l + TrOCR)` → `Ready`**.
- **Terminal:**
  ```bash
  curl -s https://visitor-vehicle-access-system-production.up.railway.app/api/anpr/network-info
  ```
  Confirm `"plate_reader_reachable": true`.

---

## 4. Health Check, Logs & Updating EC2 Code (optional)

- **Test a sample plate from your Mac (run from repo root):**
  ```bash
  curl -s -F "photo=@data/sample_plates/01 - Car close-up.jpg" http://<NEW_PUBLIC_IPV4>/api/v1/plates
  ```
- **On EC2 (via EC2 Instance Connect or SSH):**
  ```bash
  # Check systemd service status
  sudo systemctl status vvas-plate-reader --no-pager

  # View live server logs (Ctrl+C to exit)
  sudo journalctl -u vvas-plate-reader -f

  # Test a sample plate directly on EC2
  curl -s -F "photo=@/home/ubuntu/visitor-vehicle-access-system/data/sample_plates/01 - Car close-up.jpg" http://localhost/api/v1/plates

  # Pull latest plate-reader code updates and restart the service
  cd ~/visitor-vehicle-access-system && git pull && sudo systemctl restart vvas-plate-reader
  ```

---

<details>
<summary><strong>5. Systemd Service Reference (already configured on EC2)</strong></summary>

Unit file at `/etc/systemd/system/vvas-plate-reader.service`:

```ini
[Unit]
Description=VVAS Plate Reader (YOLO11l + TrOCR)
After=network.target

[Service]
Type=simple
User=root
WorkingDirectory=/home/ubuntu/visitor-vehicle-access-system/plate-reader
Environment=PLATE_READER_HOST=0.0.0.0
Environment=PORT=80
ExecStart=/home/ubuntu/visitor-vehicle-access-system/plate-reader/.venv/bin/python app.py
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

If you ever recreate this VM, write that unit file and run:
```bash
sudo systemctl daemon-reload
sudo systemctl enable --now vvas-plate-reader
```

</details>
