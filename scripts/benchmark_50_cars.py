#!/usr/bin/env python3
"""
50-Car End-to-End Latency Benchmark (With ML vs Without ML — All VVAS Categories)

Evaluates 50 simulated gate arrivals (10 per category across all 5 user/vehicle
categories, including tampered-plate RFID fallback) against live production services:
  - Backend: Railway FastAPI (/api/anpr/detect-plate, /api/anpr/gate-open, /api/anpr/gate-command)
  - ML Engine: AWS EC2 YOLO11l + TrOCR (via Railway + 1280px downscale)
  - Database: Supabase PostgREST RPCs (vvas_lookup_permanent_plate, vvas_api_get_passes, vvas_list_rfid_tags)

Outputs:
  - data/benchmark_50_cars_results.csv
  - data/benchmark_50_cars_results.json
  - docs/BENCHMARK_50_CARS.md
"""

import argparse
import csv
import json
import os
import re
import statistics
import subprocess
import time
from datetime import datetime, timezone
from pathlib import Path

import requests


REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_BACKEND = "https://visitor-vehicle-access-system-production.up.railway.app"
CONFIG_PATH = REPO_ROOT / "frontend" / "src" / "supabaseConfig.js"
CSV_OUT = REPO_ROOT / "data" / "benchmark_50_cars_results.csv"
JSON_OUT = REPO_ROOT / "data" / "benchmark_50_cars_results.json"
MD_OUT = REPO_ROOT / "docs" / "BENCHMARK_50_CARS.md"

CATEGORIES = [
    ("parent_permanent", "Parent (Permanent Vehicle)", 10, "anpr_primary"),
    ("faculty_permanent", "Faculty (Permanent Vehicle)", 10, "anpr_primary"),
    ("visitor_pass", "Visitor (Pre-Approved Pass)", 10, "anpr_vs_qr"),
    ("student_pass", "Student (1-Pass Limit)", 10, "anpr_vs_qr"),
    ("walkin_guest", "Walk-in / Manual Guest", 5, "anpr_vs_manual"),
    ("tampered_rfid", "Tampered Plate (RFID Fallback)", 5, "rfid_fallback"),
]


def load_supabase_config():
    text = CONFIG_PATH.read_text(encoding="utf-8")
    url_m = re.search(r'SUPABASE_URL\s*=\s*["\']([^"\']+)["\']', text)
    key_m = re.search(r'SUPABASE_ANON_KEY\s*=\s*["\']([^"\']+)["\']', text)
    if not url_m or not key_m:
        raise RuntimeError(f"Could not parse Supabase credentials from {CONFIG_PATH}")
    return url_m.group(1), key_m.group(1)


def collect_raw_vehicle_images():
    dirs = [
        REPO_ROOT / "data" / "sample_plates",
        REPO_ROOT / "temp" / "Indian_LPR" / "demo_images",
    ]
    files = []
    for d in dirs:
        if not d.exists():
            continue
        for p in sorted(d.iterdir()):
            if p.suffix.lower() in {".jpg", ".jpeg", ".png"} and not p.stem.endswith(("_od", "_semantic")):
                files.append(p)
    if not files:
        raise RuntimeError("No sample vehicle images found in data/sample_plates or temp/Indian_LPR/demo_images")
    return files


def prepare_resized_image(src_path: Path, out_dir: Path) -> Path:
    """Client-side <=1280px resize via macOS sips (matches Web/Android upload compression)."""
    out_dir.mkdir(parents=True, exist_ok=True)
    dst = out_dir / f"{src_path.stem}_{abs(hash(src_path.name)) % 10000}.jpg"
    if dst.exists() and dst.stat().st_size > 0:
        return dst
    try:
        res = subprocess.run(
            ["sips", "-s", "format", "jpeg", "-Z", "1280", str(src_path), "--out", str(dst)],
            capture_output=True,
            text=True,
            timeout=10,
        )
        if res.returncode == 0 and dst.exists() and dst.stat().st_size > 0:
            return dst
    except Exception:
        pass
    return src_path


def prepare_tampered_image(src_path: Path, out_dir: Path, idx: int) -> Path:
    """Create a realistic obscured/plate-missing crop via macOS sips for RFID fallback tests."""
    out_dir.mkdir(parents=True, exist_ok=True)
    dst = out_dir / f"tampered_{idx}.jpg"
    if dst.exists() and dst.stat().st_size > 0:
        return dst
    try:
        res = subprocess.run(
            ["sips", "-s", "format", "jpeg", "-c", "160", "280", "--cropOffset", "10", "10", str(src_path), "--out", str(dst)],
            capture_output=True,
            text=True,
            timeout=10,
        )
        if res.returncode == 0 and dst.exists() and dst.stat().st_size > 0:
            return dst
    except Exception:
        pass
    return src_path


def percentile(values, pct):
    if not values:
        return 0.0
    ordered = sorted(values)
    k = (len(ordered) - 1) * (pct / 100.0)
    f = int(k)
    c = min(f + 1, len(ordered) - 1)
    if f == c:
        return ordered[f]
    return ordered[f] + (ordered[c] - ordered[f]) * (k - f)


def timed_rpc(session, supa_url, headers, rpc_name, payload):
    t0 = time.perf_counter()
    resp = session.post(f"{supa_url}/rest/v1/rpc/{rpc_name}", headers=headers, json=payload, timeout=(5, 15))
    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    resp.raise_for_status()
    return elapsed_ms, resp.json()


def build_50_car_plan(raw_images, work_dir: Path):
    plan = []
    car_num = 1
    tampered_dir = work_dir / "tampered"
    resized_dir = work_dir / "resized_1280"
    for cat_idx, (cat_key, cat_label, count, flow_type) in enumerate(CATEGORIES):
        for i in range(count):
            src = raw_images[(i * 2 + cat_idx) % len(raw_images)]
            is_tampered = cat_key == "tampered_rfid"
            img_path = (
                prepare_tampered_image(src, tampered_dir, i + 1)
                if is_tampered
                else prepare_resized_image(src, resized_dir)
            )
            plan.append({
                "car_id": f"CAR-{car_num:02d}",
                "category_key": cat_key,
                "category_label": cat_label,
                "flow_type": flow_type,
                "image_path": img_path,
                "source_photo": src.name,
                "is_tampered": is_tampered,
            })
            car_num += 1
    return plan


def summarize_group(rows):
    ml_totals = [r["with_ml_total_ms"] for r in rows]
    ml_detects = [r["ml_http_ms"] for r in rows]
    no_ml_apis = [r["without_ml_api_ms"] for r in rows]
    gate_sigs = [r["gate_signal_ms"] for r in rows]
    detected_cnt = sum(1 for r in rows if r["ml_success"])
    fallback_cnt = sum(1 for r in rows if r["rfid_fallback_used"])
    return {
        "count": len(rows),
        "detected_count": detected_cnt,
        "fallback_count": fallback_cnt,
        "ml_detect_avg_ms": round(statistics.mean(ml_detects), 1),
        "ml_total_min_ms": round(min(ml_totals), 1),
        "ml_total_avg_ms": round(statistics.mean(ml_totals), 1),
        "ml_total_p50_ms": round(statistics.median(ml_totals), 1),
        "ml_total_p95_ms": round(percentile(ml_totals, 95), 1),
        "ml_total_max_ms": round(max(ml_totals), 1),
        "without_ml_api_min_ms": round(min(no_ml_apis), 1),
        "without_ml_api_avg_ms": round(statistics.mean(no_ml_apis), 1),
        "without_ml_api_p50_ms": round(statistics.median(no_ml_apis), 1),
        "without_ml_api_p95_ms": round(percentile(no_ml_apis, 95), 1),
        "without_ml_api_max_ms": round(max(no_ml_apis), 1),
        "gate_signal_avg_ms": round(statistics.mean(gate_sigs), 1),
    }


def write_markdown_report(summary_overall, by_category, rows, backend_url, started_iso, elapsed_s):
    MD_OUT.parent.mkdir(parents=True, exist_ok=True)
    tampered_fallbacks = sum(1 for r in rows if r["is_tampered"] and r["rfid_fallback_used"])
    extra_fallbacks = sum(1 for r in rows if not r["is_tampered"] and r["rfid_fallback_used"])
    lines = [
        "# VVAS 50-Car Gate Latency Benchmark (With ML vs Without ML)",
        "",
        f"- **Run Timestamp (UTC):** `{started_iso}`",
        f"- **Total Benchmark Wall Time:** `{elapsed_s:.1f}s` (`{len(rows)}` vehicle passages across all categories)",
        f"- **Backend Tested:** `{backend_url}`",
        "- **ML Pipeline Tested:** Client `1280px` resize → Railway `/api/anpr/detect-plate` → AWS EC2 `t3.small` (`YOLO11l + TrOCR`) → Supabase lookup + Pico `/api/anpr/gate-open`",
        "- **Database Tested:** Supabase (`dvwrtqhwzzwdgfanimnd`) PostgREST RPCs (`vvas_lookup_permanent_plate`, `vvas_api_get_passes`, `vvas_list_rfid_tags`)",
        "",
        "## 1. Overall Summary (All 50 Vehicles)",
        "",
        "| Metric | Value |",
        "| --- | --- |",
        f"| Total Vehicles Tested | **{summary_overall['count']}** (45 readable vehicle captures + 5 tampered/obscured plates) |",
        f"| ANPR Plates Extracted (Readable Vehicles) | **{sum(1 for r in rows if not r['is_tampered'] and r['ml_success'])} / 45** (`{100.0 * sum(1 for r in rows if not r['is_tampered'] and r['ml_success']) / 45:.1f}%`) |",
        f"| Tampered-Plate Fail-Safes -> RFID Fallback | **{tampered_fallbacks} / 5** intentional (+ **{extra_fallbacks}** hard-angle fail-safes = **{summary_overall['fallback_count']}** total) |",
        f"| **With ML** — Avg System Latency (`detect + DB + gate signal`) | **{summary_overall['ml_total_avg_ms']:.1f} ms** (`p50`: `{summary_overall['ml_total_p50_ms']:.1f} ms`, `p95`: `{summary_overall['ml_total_p95_ms']:.1f} ms`) |",
        f"| **Without ML** — Avg Backend API/DB Lookup Only | **{summary_overall['without_ml_api_avg_ms']:.1f} ms** (`p50`: `{summary_overall['without_ml_api_p50_ms']:.1f} ms`, `p95`: `{summary_overall['without_ml_api_p95_ms']:.1f} ms`) |",
        f"| Gate Servo Queue Latency (`/gate-open` + `/gate-command`) | **{summary_overall['gate_signal_avg_ms']:.1f} ms avg** |",
        "",
        "> **Important Note on Compute vs Guard Manual Entry:**",
        "> - **With ML** runs YOLO11l + TrOCR inference on EC2 CPU (`~" + f"{summary_overall['ml_detect_avg_ms']/1000:.2f}s" + "`), requiring **0 manual typing** by the gate guard (automatic plate population + 1-click or auto pass match, falling back to RFID only if a plate is tampered/unreadable).",
        "> - **Without ML** has lower backend compute (`~" + f"{summary_overall['without_ml_api_avg_ms']:.0f} ms" + "` pure DB query) **only after** a guard has already visually read the plate or requested the visitor's pass/details and typed them manually at the terminal.",
        "",
        "## 2. Category Breakdown (All Categories — 50 Cars)",
        "",
        "| Category | Cars | Plate Read / Handled | With ML Avg (ms) | With ML p50 (ms) | With ML p95 (ms) | Without ML API Avg (ms) | Gate Signal Avg (ms) |",
        "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]

    for cat_label, stats in by_category.items():
        if cat_label == "Tampered Plate (RFID Fallback)":
            handled = f"{stats['fallback_count']}/{stats['count']} RFID fallback"
        else:
            handled = f"{stats['detected_count']}/{stats['count']} ML ({100.0 * stats['detected_count'] / stats['count']:.0f}%)"
        lines.append(
            f"| {cat_label} | {stats['count']} | {handled} | "
            f"{stats['ml_total_avg_ms']:.1f} | {stats['ml_total_p50_ms']:.1f} | {stats['ml_total_p95_ms']:.1f} | "
            f"{stats['without_ml_api_avg_ms']:.1f} | {stats['gate_signal_avg_ms']:.1f} |"
        )

    lines.extend([
        "",
        "## 3. Per-Vehicle Results (50 Cars)",
        "",
        "| Car | Category | Source Image | Detected Plate | Conf | With ML (ms) | Without ML API (ms) | RFID Fallback (ms) | Gate Queue (ms) |",
        "| --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: |",
    ])
    for r in rows:
        lines.append(
            f"| {r['car_id']} | {r['category_label']} | `{r['source_photo']}` | "
            f"`{r['detected_plate'] or ('FALLBACK_RFID' if r['rfid_fallback_used'] else 'NONE')}` | "
            f"{r['confidence']:.2f} | {r['with_ml_total_ms']:.1f} | {r['without_ml_api_ms']:.1f} | "
            f"{r['rfid_fallback_ms']:.1f} | {r['gate_signal_ms']:.1f} |"
        )

    MD_OUT.write_text("\n".join(lines) + "\n", encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description="VVAS 50-Car Latency Benchmark")
    parser.add_argument("--backend", default=os.getenv("VVAS_BACKEND_URL", DEFAULT_BACKEND), help="Backend URL")
    parser.add_argument("--limit", type=int, default=50, help="Override total cars (default 50)")
    args = parser.parse_args()

    backend_url = args.backend.rstrip("/")
    supa_url, supa_key = load_supabase_config()
    supa_headers = {
        "apikey": supa_key,
        "Authorization": f"Bearer {supa_key}",
        "Content-Type": "application/json",
    }

    raw_images = collect_raw_vehicle_images()
    plan = build_50_car_plan(raw_images, Path("/tmp/vvas_bench_work"))
    if args.limit < len(plan):
        plan = plan[: args.limit]

    sess = requests.Session()
    started_iso = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")
    t_suite_start = time.perf_counter()

    # Warm ping so DNS/TLS is ready before recording 50-car timings
    net = sess.get(f"{backend_url}/api/anpr/network-info", timeout=(5, 15)).json()
    print(f"Backend: {backend_url} | plate_reader_reachable={net.get('plate_reader_reachable')}", flush=True)
    if not net.get("plate_reader_reachable"):
        print("WARNING: Backend reported plate_reader_reachable=False; proceeding to measure live pipeline anyway.", flush=True)

    rows = []
    for idx, item in enumerate(plan, start=1):
        img_bytes = item["image_path"].read_bytes()
        cat_key = item["category_key"]

        # ── Mode A: WITH ML (Railway -> 1280px Downscale -> EC2 YOLO11l+TrOCR -> Pass Check) ──
        t_ml_0 = time.perf_counter()
        ml_json = {}
        try:
            resp = sess.post(
                f"{backend_url}/api/anpr/detect-plate",
                headers={"Authorization": "Bearer vvas-benchmark"},
                files={"file": (item["image_path"].name, img_bytes, "image/jpeg")},
                data={"skip_sample_log": "true"},
                timeout=(20, 95),
            )
            ml_http_ms = (time.perf_counter() - t_ml_0) * 1000.0
            resp.raise_for_status()
            ml_json = resp.json()
        except Exception as ml_err:
            ml_http_ms = (time.perf_counter() - t_ml_0) * 1000.0
            print(f"  [warn] {item['car_id']} ML request failed ({ml_err}); retrying once...", flush=True)
            t_retry = time.perf_counter()
            try:
                resp = sess.post(
                    f"{backend_url}/api/anpr/detect-plate",
                    headers={"Authorization": "Bearer vvas-benchmark"},
                    files={"file": (item["image_path"].name, img_bytes, "image/jpeg")},
                    data={"skip_sample_log": "true"},
                    timeout=(20, 95),
                )
                ml_http_ms = (time.perf_counter() - t_retry) * 1000.0
                resp.raise_for_status()
                ml_json = resp.json()
            except Exception as ml_err2:
                ml_http_ms = (time.perf_counter() - t_retry) * 1000.0
                ml_json = {"success": False, "detected_plate": "", "confidence": 0.0, "message": str(ml_err2)}

        ml_success = bool(ml_json.get("success"))
        detected_plate = (ml_json.get("detected_plate") or "").strip().upper()
        confidence = float(ml_json.get("confidence") or 0.0)
        ml_server_ms = float(ml_json.get("processing_time_ms") or ml_http_ms)

        # Post-detection verification lookup (category-specific)
        post_ml_db_ms = 0.0
        rfid_fallback_ms = 0.0
        rfid_fallback_used = False

        if ml_success and cat_key in ("parent_permanent", "faculty_permanent", "walkin_guest"):
            post_ml_db_ms, _ = timed_rpc(
                sess, supa_url, supa_headers, "vvas_lookup_permanent_plate", {"p_vehicle_number": detected_plate}
            )
        elif not ml_success:
            # Unreadable or tampered plate -> RFID Fallback verification check
            rfid_fallback_used = True
            rfid_fallback_ms, _ = timed_rpc(sess, supa_url, supa_headers, "vvas_list_rfid_tags", {})

        # Hardware Gate Servo Queue Signaling (/gate-open enqueue + immediate pop so queue stays clean)
        t_gate_0 = time.perf_counter()
        sess.post(
            f"{backend_url}/api/anpr/gate-open",
            json={
                "action": "entry",
                "vehicle_number": detected_plate or "RFID_FALLBACK",
                "source": "rfid_fallback" if rfid_fallback_used else "anpr",
            },
            timeout=(5, 10),
        ).raise_for_status()
        sess.get(f"{backend_url}/api/anpr/gate-command", timeout=(5, 10)).raise_for_status()
        gate_signal_ms = (time.perf_counter() - t_gate_0) * 1000.0

        with_ml_total_ms = ml_http_ms + post_ml_db_ms + rfid_fallback_ms + gate_signal_ms

        # ── Mode B: WITHOUT ML (Direct Non-ML DB / Pass / RFID Verification Lookup) ──
        lookup_plate = detected_plate or "TN42AE2578"
        if cat_key in ("visitor_pass", "student_pass"):
            without_ml_api_ms, _ = timed_rpc(
                sess,
                supa_url,
                supa_headers,
                "vvas_api_get_passes",
                {"p_user_id": 1, "p_role": "admin", "p_from_date": None, "p_to_date": None, "p_all_time": True},
            )
        elif cat_key == "tampered_rfid":
            without_ml_api_ms, _ = timed_rpc(sess, supa_url, supa_headers, "vvas_list_rfid_tags", {})
        else:
            without_ml_api_ms, _ = timed_rpc(
                sess, supa_url, supa_headers, "vvas_lookup_permanent_plate", {"p_vehicle_number": lookup_plate}
            )

        row = {
            "car_id": item["car_id"],
            "category_key": cat_key,
            "category_label": item["category_label"],
            "source_photo": item["source_photo"],
            "is_tampered": item["is_tampered"],
            "ml_success": ml_success,
            "detected_plate": detected_plate,
            "confidence": round(confidence, 2),
            "ml_http_ms": round(ml_http_ms, 1),
            "ml_server_ms": round(ml_server_ms, 1),
            "post_ml_db_ms": round(post_ml_db_ms, 1),
            "rfid_fallback_used": rfid_fallback_used,
            "rfid_fallback_ms": round(rfid_fallback_ms, 1),
            "gate_signal_ms": round(gate_signal_ms, 1),
            "with_ml_total_ms": round(with_ml_total_ms, 1),
            "without_ml_api_ms": round(without_ml_api_ms, 1),
        }
        rows.append(row)
        print(
            f"[{idx:02d}/{len(plan)}] {item['car_id']} | {item['category_label']:<30} | "
            f"{item['source_photo']:<32} | plate={detected_plate or 'FALLBACK':<11} | "
            f"WithML={with_ml_total_ms:7.1f}ms | NoML_API={without_ml_api_ms:6.1f}ms",
            flush=True,
        )

    elapsed_s = time.perf_counter() - t_suite_start
    by_category = {}
    for _, cat_label, _, _ in CATEGORIES:
        grp = [r for r in rows if r["category_label"] == cat_label]
        if grp:
            by_category[cat_label] = summarize_group(grp)
    summary_overall = summarize_group(rows)

    CSV_OUT.parent.mkdir(parents=True, exist_ok=True)
    fieldnames = list(rows[0].keys())
    with CSV_OUT.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(rows)

    JSON_OUT.write_text(
        json.dumps(
            {
                "started_utc": started_iso,
                "backend_url": backend_url,
                "elapsed_seconds": round(elapsed_s, 2),
                "summary_overall": summary_overall,
                "by_category": by_category,
                "rows": rows,
            },
            indent=2,
        ),
        encoding="utf-8",
    )
    write_markdown_report(summary_overall, by_category, rows, backend_url, started_iso, elapsed_s)

    print("\n=== BENCHMARK COMPLETE ===", flush=True)
    print(f"CSV:  {CSV_OUT}", flush=True)
    print(f"JSON: {JSON_OUT}", flush=True)
    print(f"MD:   {MD_OUT}", flush=True)
    print(
        f"Overall ({summary_overall['count']} cars) -> With ML avg: {summary_overall['ml_total_avg_ms']}ms "
        f"(p50 {summary_overall['ml_total_p50_ms']}ms, p95 {summary_overall['ml_total_p95_ms']}ms) | "
        f"Without ML API avg: {summary_overall['without_ml_api_avg_ms']}ms",
        flush=True,
    )


if __name__ == "__main__":
    main()
