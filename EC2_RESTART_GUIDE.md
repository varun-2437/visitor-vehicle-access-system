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
2. Wait ~30–45 seconds until **Instance state** is **Running**. The **`vvas-plate-reader.service`** systemd unit starts automatically on boot (no manual SSH start needed).
3. Copy the **Public IPv4 address** shown on the instance summary.
   - If it changed, update `PLATE_READER_URL` in Railway (Section 3 below).
   - Quick check from anywhere: `curl -sI http://<NEW_PUBLIC_IP>` should return `HTTP/1.1 200 OK`.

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
- Check `systemd` service status on EC2:
  ```bash
  sudo systemctl status vvas-plate-reader --no-pager
  ```
- View live EC2 server logs:
  ```bash
  sudo journalctl -u vvas-plate-reader -f
  ```
- Test a sample plate directly on EC2:
  ```bash
  curl -s -F "photo=@../data/sample_plates/01 - Car close-up.jpg" http://localhost/api/v1/plates
  ```
