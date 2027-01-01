# EC2 Server — Pause & Restart Guide

Guide to **Stop (pause)** and **Start (restart)** your all-in-one AWS EC2 server (**FastAPI Backend + YOLO11l/TrOCR Plate Reader + Cloudflare Tunnel**).

| Setting | Value |
| :--- | :--- |
| **Instance** | `i-0e1d29711e65fc0de` (`VVAS - COMPLETE`) |
| **Region** | `ap-southeast-2` (Sydney) |
| **Instance Type** | `m7i-flex.large` (2 vCPU, 8 GiB RAM, 30 GiB gp3) |
| **Auto-Start Services** | `vvas-plate-reader` (`:7860`), `vvas-backend` (`:8000`), `cloudflared` |
| **Fixed HTTPS Domains** | `https://api.fluffywoofminion.shop` & `https://anpr.fluffywoofminion.shop` |
| **While Stopped Fallback** | **Vercel Serverless + Hugging Face Space** (`Auto` mode, `$0/month`) |

---

## 1. Pausing EC2 (to save AWS credits)

1. Open **AWS Console → EC2 → Instances**, select **`i-0e1d29711e65fc0de (VVAS - COMPLETE)`**, and click **Instance state → Stop instance** *(or run via CLI)*:
   ```bash
   aws ec2 stop-instances --instance-ids i-0e1d29711e65fc0de --region ap-southeast-2
   ```
2. In **Guard Console → Settings**, keep **Backend API Service** on **`Auto (LAN / Vercel)`** so Web and Android continue scanning plates via Vercel Serverless + Hugging Face while EC2 is off.

---

## 2. Starting EC2 (Zero IP Setup Needed)

1. Open **AWS Console → EC2 → Instances**, select **`i-0e1d29711e65fc0de`**, and click **Instance state → Start instance** *(or run via CLI)*:
   ```bash
   aws ec2 start-instances --instance-ids i-0e1d29711e65fc0de --region ap-southeast-2
   ```
2. Wait ~30–45 seconds. All three `systemd` services boot automatically and reconnect `cloudflared`, so **no IP, DNS, or Elastic IP updates are needed**:
   ```bash
   curl -s https://api.fluffywoofminion.shop/
   curl -s https://api.fluffywoofminion.shop/api/anpr/network-info
   ```
3. To route all traffic (including Live GateCam & Pico bridge) through EC2, open **Guard Console → Settings** (Web or Android) and select **AWS EC2** (`https://api.fluffywoofminion.shop`).

---

## 3. Maintenance & Logs (via SSH)

```bash
# Connect to EC2 (replace <PUBLIC_IP> with current instance IP from AWS Console)
ssh -i "/Users/murugeshvarun/Downloads/vvas main.pem" ubuntu@<PUBLIC_IP>

# Check all 3 services
sudo systemctl status vvas-plate-reader vvas-backend cloudflared --no-pager

# Follow logs
sudo journalctl -u vvas-backend -u vvas-plate-reader -f

# Pull latest repo updates & restart
cd ~/visitor-vehicle-access-system && git pull --ff-only origin main
sudo systemctl restart vvas-plate-reader vvas-backend
```
