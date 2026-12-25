# EC2 ANPR Server — Pause & Restart Guide

This guide explains what to do whenever you **Stop (pause)** and **Start (restart)** your AWS EC2 instance (`i-0fac13d8767b1bb57`, `t3.small`).

---

## 1. Pausing the EC2 VM (to save credits)
1. Open **AWS Console → EC2 → Instances**.
2. Select **`i-0fac13d8767b1bb57 (VVAS)`**.
3. Click **Instance state → Stop instance**.
   - Compute billing drops to **$0/hr** while stopped (only the 20 GiB EBS volume stays active).

---

## 2. Restarting the EC2 VM
1. In **EC2 → Instances**, select **`i-0fac13d8767b1bb57 (VVAS)`** and click **Instance state → Start instance**.
2. Wait ~30 seconds until **Instance state** is **Running**, and copy the new **Public IPv4 address** (unless you attached an Elastic IP).
3. Click **Connect → EC2 Instance Connect → Connect** and run:
   ```bash
   cd ~/visitor-vehicle-access-system/plate-reader
   sudo PLATE_READER_HOST=0.0.0.0 PORT=80 nohup .venv/bin/python app.py > ~/plate-reader.log 2>&1 &
   sleep 3 && curl -sI http://localhost | head -n 5
   ```
   You should see `HTTP/1.1 200 OK`.

---

## 3. Update Railway (if the Public IPv4 changed)
1. Open **Railway → `visitor-vehicle-access-system` → Variables**.
2. Update **`PLATE_READER_URL`** to:
   ```text
   http://<NEW_PUBLIC_IPV4>/api/v1/plates
   ```
3. Railway will redeploy automatically (~30s).
4. Open the **VVAS Dashboard** → click **`↻ Refresh / Wake`** in the top status dropdown to confirm **ANPR Model (`YOLO11l + TrOCR`): Ready**.

---

## 4. Quick Health Check & Logs (optional)
- View live EC2 server logs:
  ```bash
  tail -n 50 -f ~/plate-reader.log
  ```
- Test a sample plate directly on EC2:
  ```bash
  curl -s -F "photo=@../data/sample_plates/01 - Car close-up.jpg" http://localhost/api/v1/plates
  ```
