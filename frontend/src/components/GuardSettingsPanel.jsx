import { useState, useEffect } from "react";
import API, { resolveApiBaseUrl } from "../api";
import {
  formatAndValidateServiceHost,
  getBackendServiceConfig,
  saveBackendServiceConfig,
  getPlateReaderServiceConfig,
  savePlateReaderServiceConfig,
  fetchSharedServiceSettings,
  saveSharedServiceSettings,
} from "../utils/serviceConfig";
import {
  SettingsIcon,
  ServerIcon,
  CpuIcon,
  CheckCircleIcon,
  AlertCircleIcon,
  RefreshIcon,
} from "./Icons";

const BACKEND_MODES = [
  { id: "auto", label: "Auto (LAN / Vercel)" },
  { id: "vercel", label: "Vercel Serverless (24/7)" },
  { id: "railway", label: "Railway Cloud" },
  { id: "aws", label: "AWS EC2" },
  { id: "mac", label: "Local Mac (LAN)" },
  { id: "custom", label: "Custom URL" },
];

const PLATE_MODES = [
  { id: "auto", label: "Auto (EC2 -> HF)" },
  { id: "aws", label: "AWS EC2" },
  { id: "mac", label: "Local Mac (LAN)" },
  { id: "hf", label: "Hugging Face Space" },
  { id: "custom", label: "Custom URL" },
];

export default function GuardSettingsPanel({ setToast }) {
  const initialBackend = getBackendServiceConfig();
  const initialPlate = getPlateReaderServiceConfig();

  const [backendMode, setBackendMode] = useState(initialBackend.mode);
  const [backendHost, setBackendHost] = useState(initialBackend.host);
  const [backendCheck, setBackendCheck] = useState({ testing: false, ok: null, text: "" });

  const [plateMode, setPlateMode] = useState(initialPlate.mode);
  const [plateHost, setPlateHost] = useState(initialPlate.host);
  const [plateCheck, setPlateCheck] = useState({ testing: false, ok: null, text: "" });

  useEffect(() => {
    let mounted = true;
    fetchSharedServiceSettings().then((shared) => {
      if (!mounted || !shared) return;
      const bMode = shared.backend_mode || "auto";
      const bUrl = shared.backend_url || "";
      const pMode = shared.plate_reader_mode || "auto";
      const pUrl = shared.plate_reader_url || "";
      setBackendMode(bMode);
      setBackendHost(bUrl);
      saveBackendServiceConfig(bMode, bUrl, bUrl);
      setPlateMode(pMode);
      setPlateHost(pUrl);
      savePlateReaderServiceConfig(pMode, pUrl, pUrl);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const backendPreview = formatAndValidateServiceHost("backend", backendMode, backendHost);
  const platePreview = formatAndValidateServiceHost("plate", plateMode, plateHost);

  const effectiveBackendUrl =
    backendMode === "auto"
      ? resolveApiBaseUrl()
      : backendPreview.formattedUrl || "(invalid)";

  const handleSaveBackend = async (testFirst = false) => {
    if (!backendPreview.valid) {
      setBackendCheck({ testing: false, ok: false, text: backendPreview.error });
      setToast?.({ message: backendPreview.error, type: "error" });
      return;
    }

    const targetUrl =
      backendMode === "auto" ? resolveApiBaseUrl() : backendPreview.formattedUrl;

    saveBackendServiceConfig(backendMode, backendHost.trim(), backendPreview.formattedUrl);
    const user = JSON.parse(localStorage.getItem("user") || "null");
    await saveSharedServiceSettings({
      backend_mode: backendMode,
      backend_url: backendPreview.formattedUrl,
      plate_reader_mode: plateMode,
      plate_reader_url: platePreview.formattedUrl,
      user_id: user?.id || null,
    });

    if (testFirst) {
      setBackendCheck({ testing: true, ok: null, text: `Checking ${targetUrl}...` });
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 6000);
        const res = await fetch(`${targetUrl.replace(/\/+$/, "")}/`, {
          signal: controller.signal,
        });
        clearTimeout(timer);
        if (res.ok) {
          setBackendCheck({ testing: false, ok: true, text: `Connected to ${targetUrl}` });
          setToast?.({ message: `Backend active at ${targetUrl}`, type: "success" });
        } else {
          setBackendCheck({ testing: false, ok: false, text: `Responded HTTP ${res.status} at ${targetUrl}` });
          setToast?.({ message: `Backend returned HTTP ${res.status}`, type: "error" });
        }
      } catch {
        setBackendCheck({ testing: false, ok: false, text: `Unreachable: ${targetUrl}` });
        setToast?.({ message: `Backend saved, but ${targetUrl} is unreachable`, type: "error" });
      }
    } else {
      setBackendCheck({ testing: false, ok: true, text: `Saved: ${targetUrl}` });
      setToast?.({ message: "Backend service updated", type: "success" });
    }
  };

  const handleSavePlateReader = async (testFirst = false) => {
    if (!platePreview.valid) {
      setPlateCheck({ testing: false, ok: false, text: platePreview.error });
      setToast?.({ message: platePreview.error, type: "error" });
      return;
    }

    savePlateReaderServiceConfig(plateMode, plateHost.trim(), platePreview.formattedUrl);
    const user = JSON.parse(localStorage.getItem("user") || "null");
    await saveSharedServiceSettings({
      backend_mode: backendMode,
      backend_url: backendPreview.formattedUrl,
      plate_reader_mode: plateMode,
      plate_reader_url: platePreview.formattedUrl,
      user_id: user?.id || null,
    });

    // Push runtime config to active backend if online
    try {
      await API.post("/api/anpr/service-config", {
        plate_reader_mode: plateMode,
        plate_reader_url: platePreview.formattedUrl,
      });
    } catch {
      // Backend might be offline; localStorage still sends headers on every request
    }

    if (testFirst) {
      const probeBase = (platePreview.formattedUrl || "").split("/api/")[0];
      setPlateCheck({
        testing: true,
        ok: null,
        text: probeBase ? `Checking ${probeBase}...` : "Checking backend ANPR engines...",
      });
      try {
        if (probeBase && (plateMode === "mac" || plateMode === "aws" || plateMode === "hf" || plateMode === "custom")) {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 6500);
          const probeTarget = plateMode === "hf" ? `${probeBase}/gradio_api/info` : `${probeBase}/`;
          const res = await fetch(probeTarget, { signal: controller.signal });
          clearTimeout(timer);
          if (res.ok) {
            setPlateCheck({ testing: false, ok: true, text: `Plate Reader ready at ${probeBase}` });
            setToast?.({ message: "Plate Reader online and saved", type: "success" });
            return;
          }
          setPlateCheck({ testing: false, ok: false, text: `Returned HTTP ${res.status} at ${probeBase}` });
          setToast?.({ message: `Plate Reader returned HTTP ${res.status}`, type: "error" });
        } else {
          const res = await API.get("/api/anpr/network-info?wake=true");
          const up = Boolean(res.data?.plate_reader_reachable);
          setPlateCheck({
            testing: false,
            ok: up,
            text: up ? `Active: ${res.data?.anpr_summary || "Ready"}` : "No active ANPR node detected",
          });
          setToast?.({
            message: up ? "Plate Reader saved and active" : "Saved, but ANPR engine appears offline",
            type: up ? "success" : "error",
          });
        }
      } catch {
        setPlateCheck({
          testing: false,
          ok: false,
          text: probeBase ? `Could not reach ${probeBase}` : "Backend unreachable to probe ANPR",
        });
        setToast?.({ message: "Saved locally, but test connection failed", type: "error" });
      }
    } else {
      setPlateCheck({
        testing: false,
        ok: true,
        text: plateMode === "auto" ? "Saved: Auto (EC2 -> HF)" : `Saved: ${platePreview.formattedUrl}`,
      });
      setToast?.({ message: "Plate Reader setting updated", type: "success" });
    }
  };

  return (
    <div className="panel" style={{ display: "grid", gap: "18px" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "10px" }}>
        <div>
          <h3 style={{ display: "flex", alignItems: "center", gap: "8px", margin: 0 }}>
            <SettingsIcon size={18} /> Guard Console Service Settings
          </h3>
          <p className="muted" style={{ margin: "4px 0 0", fontSize: "13px" }}>
            Choose where the Backend API and Plate Reader (ANPR) run (AWS EC2, Local Mac LAN, Hugging Face, or Railway).
          </p>
        </div>
      </div>

      {/* Backend API Service */}
      <div
        style={{
          border: "1px solid var(--border, #e2e8f0)",
          borderRadius: "12px",
          padding: "16px",
          background: "var(--surface, #ffffff)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "8px", fontWeight: 700, marginBottom: "10px" }}>
          <ServerIcon size={16} /> Backend API Service
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", marginBottom: "12px" }}>
          {BACKEND_MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              className={`btn btn-sm ${backendMode === m.id ? "btn-primary" : "btn-outline"}`}
              onClick={() => {
                setBackendMode(m.id);
                setBackendCheck({ testing: false, ok: null, text: "" });
              }}
            >
              {m.label}
            </button>
          ))}
        </div>

        {(backendMode === "aws" || backendMode === "mac" || backendMode === "custom") && (
          <div style={{ marginBottom: "10px" }}>
            <label style={{ display: "block", fontSize: "12px", fontWeight: 600, marginBottom: "4px" }}>
              {backendMode === "mac"
                ? "Mac LAN IP (auto-formats to http://<ip>:8000)"
                : backendMode === "aws"
                ? "AWS EC2 Public IP or Domain (auto-formats to http://<ip>:8000 or https://<domain>)"
                : "Full Backend URL"}
            </label>
            <input
              type="text"
              className="input"
              value={backendHost}
              onChange={(e) => {
                setBackendHost(e.target.value);
                setBackendCheck({ testing: false, ok: null, text: "" });
              }}
              placeholder={
                backendMode === "mac"
                  ? "192.168.1.15"
                  : backendMode === "aws"
                  ? "54.66.207.118"
                  : "https://api.example.com"
              }
              style={{ width: "100%", maxWidth: "420px" }}
            />
          </div>
        )}

        <div style={{ fontSize: "12px", color: "#475569", marginBottom: "12px" }}>
          <strong>Resolved Endpoint:</strong>{" "}
          <code style={{ background: "#f1f5f9", padding: "2px 6px", borderRadius: "4px" }}>
            {effectiveBackendUrl}
          </code>
          {!backendPreview.valid && (
            <div style={{ color: "#b91c1c", marginTop: "4px", display: "flex", alignItems: "center", gap: "4px" }}>
              <AlertCircleIcon size={13} /> {backendPreview.error}
            </div>
          )}
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "center" }}>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => handleSaveBackend(false)}
          >
            Save Backend
          </button>
          <button
            type="button"
            className="btn btn-sm btn-outline"
            disabled={backendCheck.testing}
            onClick={() => handleSaveBackend(true)}
            style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}
          >
            <RefreshIcon size={13} /> {backendCheck.testing ? "Testing..." : "Save & Test"}
          </button>
          <button
            type="button"
            className="btn btn-sm btn-outline"
            onClick={async () => {
              setBackendMode("auto");
              setBackendHost("");
              saveBackendServiceConfig("auto", "", "");
              await saveSharedServiceSettings({
                backend_mode: "auto",
                backend_url: "",
                plate_reader_mode: plateMode,
                plate_reader_url: platePreview.formattedUrl,
              });
              setBackendCheck({ testing: false, ok: true, text: "Reset to Auto" });
            }}
          >
            Reset Auto
          </button>
          {backendCheck.text && (
            <span
              style={{
                fontSize: "12px",
                fontWeight: 600,
                color: backendCheck.ok ? "#15803d" : backendCheck.ok === false ? "#b91c1c" : "#475569",
                display: "inline-flex",
                alignItems: "center",
                gap: "4px",
              }}
            >
              {backendCheck.ok ? <CheckCircleIcon size={14} /> : backendCheck.ok === false ? <AlertCircleIcon size={14} /> : null}
              {backendCheck.text}
            </span>
          )}
        </div>
      </div>

      {/* Plate Reader (ANPR) Service */}
      <div
        style={{
          border: "1px solid var(--border, #e2e8f0)",
          borderRadius: "12px",
          padding: "16px",
          background: "var(--surface, #ffffff)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "8px", fontWeight: 700, marginBottom: "10px" }}>
          <CpuIcon size={16} /> Plate Reader (ANPR) Service
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", marginBottom: "12px" }}>
          {PLATE_MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              className={`btn btn-sm ${plateMode === m.id ? "btn-primary" : "btn-outline"}`}
              onClick={() => {
                setPlateMode(m.id);
                setPlateCheck({ testing: false, ok: null, text: "" });
              }}
            >
              {m.label}
            </button>
          ))}
        </div>

        {(plateMode === "aws" || plateMode === "mac" || plateMode === "custom") && (
          <div style={{ marginBottom: "10px" }}>
            <label style={{ display: "block", fontSize: "12px", fontWeight: 600, marginBottom: "4px" }}>
              {plateMode === "mac"
                ? "Mac LAN IP (auto-formats to http://<ip>:7860/api/v1/plates)"
                : plateMode === "aws"
                ? "AWS EC2 IP or Domain (blank defaults to anpr.fluffywoofminion.shop)"
                : "Full Plate Reader URL"}
            </label>
            <input
              type="text"
              className="input"
              value={plateHost}
              onChange={(e) => {
                setPlateHost(e.target.value);
                setPlateCheck({ testing: false, ok: null, text: "" });
              }}
              placeholder={
                plateMode === "mac"
                  ? "192.168.1.15"
                  : plateMode === "aws"
                  ? "anpr.fluffywoofminion.shop or 54.66.207.118"
                  : "http://192.168.1.15:7860/api/v1/plates"
              }
              style={{ width: "100%", maxWidth: "420px" }}
            />
          </div>
        )}

        <div style={{ fontSize: "12px", color: "#475569", marginBottom: "12px" }}>
          <strong>Resolved Endpoint:</strong>{" "}
          <code style={{ background: "#f1f5f9", padding: "2px 6px", borderRadius: "4px" }}>
            {plateMode === "auto" ? "Auto (Backend EC2 -> Hugging Face)" : platePreview.formattedUrl || "(invalid)"}
          </code>
          {!platePreview.valid && (
            <div style={{ color: "#b91c1c", marginTop: "4px", display: "flex", alignItems: "center", gap: "4px" }}>
              <AlertCircleIcon size={13} /> {platePreview.error}
            </div>
          )}
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "center" }}>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => handleSavePlateReader(false)}
          >
            Save Plate Reader
          </button>
          <button
            type="button"
            className="btn btn-sm btn-outline"
            disabled={plateCheck.testing}
            onClick={() => handleSavePlateReader(true)}
            style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}
          >
            <RefreshIcon size={13} /> {plateCheck.testing ? "Testing..." : "Save & Test"}
          </button>
          <button
            type="button"
            className="btn btn-sm btn-outline"
            onClick={async () => {
              setPlateMode("auto");
              setPlateHost("");
              savePlateReaderServiceConfig("auto", "", "");
              await saveSharedServiceSettings({
                backend_mode: backendMode,
                backend_url: backendPreview.formattedUrl,
                plate_reader_mode: "auto",
                plate_reader_url: "",
              });
              try {
                await API.post("/api/anpr/service-config", {
                  plate_reader_mode: "auto",
                  plate_reader_url: "",
                });
              } catch {
                // ignore when offline
              }
              setPlateCheck({ testing: false, ok: true, text: "Reset to Auto" });
            }}
          >
            Reset Auto
          </button>
          {plateCheck.text && (
            <span
              style={{
                fontSize: "12px",
                fontWeight: 600,
                color: plateCheck.ok ? "#15803d" : plateCheck.ok === false ? "#b91c1c" : "#475569",
                display: "inline-flex",
                alignItems: "center",
                gap: "4px",
              }}
            >
              {plateCheck.ok ? <CheckCircleIcon size={14} /> : plateCheck.ok === false ? <AlertCircleIcon size={14} /> : null}
              {plateCheck.text}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
