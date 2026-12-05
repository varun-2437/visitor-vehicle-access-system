# Dockerfile for VVAS FastAPI + ANPR Backend (ARM64 / Raspberry Pi 4 compatible)
FROM python:3.11-slim

WORKDIR /app

# System dependencies for psycopg2, Pillow, and OpenCV/ANPR libraries
RUN apt-get update && apt-get install -y --no-install-recommends \
    gcc \
    libpq-dev \
    libgl1 \
    libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

EXPOSE 8000
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
