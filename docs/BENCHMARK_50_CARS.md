# VVAS 50-Car Gate Latency Benchmark (With ML vs Without ML)

- **Run Timestamp (UTC):** `2026-12-25 16:17:59 UTC`
- **Total Benchmark Wall Time:** `681.0s` (`50` vehicle passages across all categories)
- **Backend Tested:** `https://visitor-vehicle-access-system-production.up.railway.app`
- **ML Pipeline Tested:** Client `1280px` resize → Railway `/api/anpr/detect-plate` → AWS EC2 `t3.small` (`YOLO11l + TrOCR`) → Supabase lookup + Pico `/api/anpr/gate-open`
- **Database Tested:** Supabase (`dvwrtqhwzzwdgfanimnd`) PostgREST RPCs (`vvas_lookup_permanent_plate`, `vvas_api_get_passes`, `vvas_list_rfid_tags`)

## 1. Overall Summary (All 50 Vehicles)

| Metric | Value |
| --- | --- |
| Total Vehicles Tested | **50** (45 readable vehicle captures + 5 tampered/obscured plates) |
| ANPR Plates Extracted (Readable Vehicles) | **43 / 45** (`95.6%`) |
| Tampered-Plate Fail-Safes -> RFID Fallback | **5 / 5** intentional (+ **2** hard-angle fail-safes = **7** total) |
| **With ML** — Avg System Latency (`detect + DB + gate signal`) | **13093.8 ms** (`p50`: `10484.1 ms`, `p95`: `26792.8 ms`) |
| **Without ML** — Avg Backend API/DB Lookup Only | **288.9 ms** (`p50`: `140.8 ms`, `p95`: `1474.2 ms`) |
| Gate Servo Queue Latency (`/gate-open` + `/gate-command`) | **1045.0 ms avg** |

> **Important Note on Compute vs Guard Manual Entry:**
> - **With ML** runs YOLO11l + TrOCR inference on EC2 CPU (`~11.90s`), requiring **0 manual typing** by the gate guard (automatic plate population + 1-click or auto pass match, falling back to RFID only if a plate is tampered/unreadable).
> - **Without ML** has lower backend compute (`~289 ms` pure DB query) **only after** a guard has already visually read the plate or requested the visitor's pass/details and typed them manually at the terminal.

## 2. Category Breakdown (All Categories — 50 Cars)

| Category | Cars | Plate Read / Handled | With ML Avg (ms) | With ML p50 (ms) | With ML p95 (ms) | Without ML API Avg (ms) | Gate Signal Avg (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Parent (Permanent Vehicle) | 10 | 9/10 ML (90%) | 15941.4 | 15602.5 | 25488.9 | 456.6 | 1400.2 |
| Faculty (Permanent Vehicle) | 10 | 10/10 ML (100%) | 10580.1 | 7852.5 | 17034.0 | 135.2 | 819.9 |
| Visitor (Pre-Approved Pass) | 10 | 9/10 ML (90%) | 14451.2 | 11643.4 | 28761.1 | 206.4 | 899.6 |
| Student (1-Pass Limit) | 10 | 10/10 ML (100%) | 14003.0 | 11180.4 | 28249.5 | 541.2 | 1386.6 |
| Walk-in / Manual Guest | 5 | 5/5 ML (100%) | 14086.2 | 9130.7 | 26168.6 | 113.3 | 676.6 |
| Tampered Plate (RFID Fallback) | 5 | 5/5 RFID fallback | 6900.8 | 5205.9 | 12061.5 | 96.6 | 760.4 |

## 3. Per-Vehicle Results (50 Cars)

| Car | Category | Source Image | Detected Plate | Conf | With ML (ms) | Without ML API (ms) | RFID Fallback (ms) | Gate Queue (ms) |
| --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| CAR-01 | Parent (Permanent Vehicle) | `01 - Car close-up.jpg` | `GJ07BR1336` | 0.80 | 11655.2 | 1620.5 | 0.0 | 4513.6 |
| CAR-02 | Parent (Permanent Vehicle) | `03 - Motorcycle two-line plate.jpg` | `GJ15DS1889` | 0.72 | 18437.3 | 122.9 | 0.0 | 1027.1 |
| CAR-03 | Parent (Permanent Vehicle) | `05 - Parked car.jpg` | `TN37CR4019` | 0.89 | 6627.9 | 303.8 | 0.0 | 764.8 |
| CAR-04 | Parent (Permanent Vehicle) | `1.jpg` | `DL2CAY3180` | 0.84 | 13353.1 | 1628.2 | 0.0 | 3555.0 |
| CAR-05 | Parent (Permanent Vehicle) | `3.jpg` | `TS08FM8888` | 0.72 | 11747.4 | 122.3 | 0.0 | 627.5 |
| CAR-06 | Parent (Permanent Vehicle) | `5.jpeg` | `TN42F8530` | 0.85 | 18952.1 | 105.3 | 0.0 | 743.5 |
| CAR-07 | Parent (Permanent Vehicle) | `7.jpg` | `TN42AP4757` | 0.88 | 26118.8 | 127.6 | 0.0 | 704.0 |
| CAR-08 | Parent (Permanent Vehicle) | `IMG20261209082924.jpg` | `FALLBACK_RFID` | 0.00 | 24719.1 | 114.3 | 105.1 | 669.9 |
| CAR-09 | Parent (Permanent Vehicle) | `20201031_133155_3220.jpg` | `GJ02CG7862` | 0.83 | 9951.5 | 286.8 | 0.0 | 687.8 |
| CAR-10 | Parent (Permanent Vehicle) | `VID_20201027_154255-1_3396.jpg` | `TN22DA5047` | 0.85 | 17851.9 | 134.3 | 0.0 | 708.6 |
| CAR-11 | Faculty (Permanent Vehicle) | `02 - Car rear.jpg` | `MH01BU5207` | 0.86 | 7059.0 | 116.9 | 0.0 | 720.9 |
| CAR-12 | Faculty (Permanent Vehicle) | `04 - Distant car.jpg` | `GJ01KR7799` | 0.80 | 11016.7 | 137.4 | 0.0 | 677.9 |
| CAR-13 | Faculty (Permanent Vehicle) | `06 - Night photo.jpg` | `DL3CAW2927` | 0.85 | 7123.8 | 107.4 | 0.0 | 697.7 |
| CAR-14 | Faculty (Permanent Vehicle) | `2.jpg` | `MH12JC2813` | 0.86 | 7640.9 | 120.7 | 0.0 | 1323.6 |
| CAR-15 | Faculty (Permanent Vehicle) | `4.jpg` | `MH14DX5842` | 0.86 | 7239.6 | 230.1 | 0.0 | 900.6 |
| CAR-16 | Faculty (Permanent Vehicle) | `6.jpeg` | `TN47AE2578` | 0.33 | 16074.8 | 124.7 | 0.0 | 1145.3 |
| CAR-17 | Faculty (Permanent Vehicle) | `IMG20261209082920.jpg` | `TN66B7150` | 0.88 | 8064.1 | 127.7 | 0.0 | 652.2 |
| CAR-18 | Faculty (Permanent Vehicle) | `IMG20261209083359.jpg` | `TN69TH3255` | 0.73 | 17175.4 | 132.7 | 0.0 | 724.0 |
| CAR-19 | Faculty (Permanent Vehicle) | `NO20200731-075035-000056-converted_267.png` | `DL1CR9541` | 0.91 | 7545.2 | 129.4 | 0.0 | 683.3 |
| CAR-20 | Faculty (Permanent Vehicle) | `final_merged_219468.jpg` | `HR35A0398` | 0.44 | 16861.1 | 125.3 | 0.0 | 673.4 |
| CAR-21 | Visitor (Pre-Approved Pass) | `03 - Motorcycle two-line plate.jpg` | `GJ15DS1889` | 0.72 | 14669.6 | 179.8 | 0.0 | 702.9 |
| CAR-22 | Visitor (Pre-Approved Pass) | `05 - Parked car.jpg` | `TN37CR4019` | 0.89 | 7501.0 | 175.1 | 0.0 | 667.2 |
| CAR-23 | Visitor (Pre-Approved Pass) | `1.jpg` | `DL2CAY3180` | 0.84 | 9429.4 | 314.9 | 0.0 | 1225.6 |
| CAR-24 | Visitor (Pre-Approved Pass) | `3.jpg` | `TS08FM8888` | 0.72 | 8441.6 | 176.0 | 0.0 | 610.2 |
| CAR-25 | Visitor (Pre-Approved Pass) | `5.jpeg` | `TN42F8530` | 0.85 | 21587.3 | 399.2 | 0.0 | 1752.5 |
| CAR-26 | Visitor (Pre-Approved Pass) | `7.jpg` | `TN42AP4757` | 0.88 | 33468.4 | 183.2 | 0.0 | 647.7 |
| CAR-27 | Visitor (Pre-Approved Pass) | `IMG20261209082924.jpg` | `FALLBACK_RFID` | 0.00 | 23007.8 | 160.3 | 128.7 | 670.9 |
| CAR-28 | Visitor (Pre-Approved Pass) | `20201031_133155_3220.jpg` | `GJ02CG7862` | 0.83 | 6191.8 | 156.7 | 0.0 | 635.7 |
| CAR-29 | Visitor (Pre-Approved Pass) | `VID_20201027_154255-1_3396.jpg` | `TN22DA5047` | 0.85 | 13857.4 | 161.0 | 0.0 | 627.7 |
| CAR-30 | Visitor (Pre-Approved Pass) | `01 - Car close-up.jpg` | `GJ07BR1336` | 0.80 | 6357.7 | 158.2 | 0.0 | 1455.7 |
| CAR-31 | Student (1-Pass Limit) | `04 - Distant car.jpg` | `GJ01KR7799` | 0.80 | 9155.6 | 173.0 | 0.0 | 1146.2 |
| CAR-32 | Student (1-Pass Limit) | `06 - Night photo.jpg` | `DL3CAW2927` | 0.85 | 6211.9 | 1066.3 | 0.0 | 1357.4 |
| CAR-33 | Student (1-Pass Limit) | `2.jpg` | `MH12JC2813` | 0.86 | 17904.4 | 179.4 | 0.0 | 2452.0 |
| CAR-34 | Student (1-Pass Limit) | `4.jpg` | `MH14DX5842` | 0.86 | 7697.0 | 1927.2 | 0.0 | 1836.5 |
| CAR-35 | Student (1-Pass Limit) | `6.jpeg` | `TN47AE2578` | 0.33 | 32788.6 | 1295.4 | 0.0 | 3285.3 |
| CAR-36 | Student (1-Pass Limit) | `IMG20261209082920.jpg` | `TN66B7150` | 0.88 | 22701.8 | 158.2 | 0.0 | 753.2 |
| CAR-37 | Student (1-Pass Limit) | `IMG20261209083359.jpg` | `TN69TH3255` | 0.73 | 13205.1 | 148.7 | 0.0 | 630.9 |
| CAR-38 | Student (1-Pass Limit) | `NO20200731-075035-000056-converted_267.png` | `DL1CR9541` | 0.91 | 7418.9 | 151.8 | 0.0 | 915.7 |
| CAR-39 | Student (1-Pass Limit) | `final_merged_219468.jpg` | `HR35A0398` | 0.44 | 16545.1 | 144.1 | 0.0 | 720.8 |
| CAR-40 | Student (1-Pass Limit) | `02 - Car rear.jpg` | `MH01BU5207` | 0.86 | 6401.5 | 167.5 | 0.0 | 768.4 |
| CAR-41 | Walk-in / Manual Guest | `05 - Parked car.jpg` | `TN37CR4019` | 0.89 | 6183.5 | 121.5 | 0.0 | 781.7 |
| CAR-42 | Walk-in / Manual Guest | `1.jpg` | `DL2CAY3180` | 0.84 | 6307.1 | 115.4 | 0.0 | 697.6 |
| CAR-43 | Walk-in / Manual Guest | `3.jpg` | `TS08FM8888` | 0.72 | 9130.7 | 122.1 | 0.0 | 627.4 |
| CAR-44 | Walk-in / Manual Guest | `5.jpeg` | `TN42F8530` | 0.85 | 21465.6 | 95.5 | 0.0 | 683.0 |
| CAR-45 | Walk-in / Manual Guest | `7.jpg` | `TN42AP4757` | 0.88 | 27344.3 | 112.0 | 0.0 | 593.3 |
| CAR-46 | Tampered Plate (RFID Fallback) | `06 - Night photo.jpg` | `FALLBACK_RFID` | 0.00 | 5110.8 | 109.9 | 108.3 | 647.9 |
| CAR-47 | Tampered Plate (RFID Fallback) | `2.jpg` | `FALLBACK_RFID` | 0.00 | 4951.6 | 92.7 | 97.0 | 804.7 |
| CAR-48 | Tampered Plate (RFID Fallback) | `4.jpg` | `FALLBACK_RFID` | 0.00 | 13690.6 | 99.2 | 130.6 | 746.0 |
| CAR-49 | Tampered Plate (RFID Fallback) | `6.jpeg` | `FALLBACK_RFID` | 0.00 | 5544.9 | 88.3 | 95.4 | 827.3 |
| CAR-50 | Tampered Plate (RFID Fallback) | `IMG20261209082920.jpg` | `FALLBACK_RFID` | 0.00 | 5205.9 | 93.1 | 92.3 | 776.3 |
