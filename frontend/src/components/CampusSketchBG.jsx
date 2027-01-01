import { useState, useEffect } from "react";
import ampWebp from "../assets/campus_gifs/Amp.webp";
import amvWebp from "../assets/campus_gifs/Amv.webp";

const CAMPUS_SKETCHES = [
  { key: "amv-top-left", src: amvWebp, alt: "Amrita Coimbatore Campus", className: "sketch-gif gif-top-left" },
  { key: "amp-top-right", src: ampWebp, alt: "Amrita Amritapuri Campus", className: "sketch-gif gif-top-right" },
  { key: "chn-mid-left", src: ampWebp, alt: "Amrita Chennai Campus", className: "sketch-gif gif-mid-left" },
  { key: "fbd-mid-right", src: amvWebp, alt: "Amrita Faridabad Campus", className: "sketch-gif gif-mid-right" },
  { key: "khi-bottom-left", src: ampWebp, alt: "Amrita Kollam Campus", className: "sketch-gif gif-bottom-left" },
  { key: "blr-bottom-right", src: amvWebp, alt: "Amrita Bengaluru Campus", className: "sketch-gif gif-bottom-right" },
];

export default function CampusSketchBG() {
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== "undefined" && window.matchMedia
      ? window.matchMedia("(min-width: 769px)").matches
      : false
  );
  const [failed, setFailed] = useState({});

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(min-width: 769px)");
    const onChange = (e) => setIsDesktop(e.matches);
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);

  if (!isDesktop) return null;

  return (
    <div className="campus-sketch-overlay" aria-hidden="true">
      {CAMPUS_SKETCHES.map((item) =>
        failed[item.key] ? null : (
          <img
            key={item.key}
            src={item.src}
            alt={item.alt}
            className={item.className}
            decoding="async"
            onError={() => setFailed((prev) => ({ ...prev, [item.key]: true }))}
          />
        )
      )}
    </div>
  );
}
