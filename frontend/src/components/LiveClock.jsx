import { useState, useEffect } from "react";
import { CalendarIcon, ClockIcon } from "./Icons";

const DATE_FORMATTER = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric",
});

const TIME_FORMATTER = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

export default function LiveClock() {
  const [time, setTime] = useState(() => new Date());

  useEffect(() => {
    const mq = typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(min-width: 769px)") : null;
    let timer = null;

    const stop = () => {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    };

    const sync = () => {
      stop();
      const visible = !document.hidden;
      const desktop = !mq || mq.matches;
      if (visible && desktop) {
        setTime(new Date());
        timer = setInterval(() => setTime(new Date()), 1000);
      }
    };

    sync();
    document.addEventListener("visibilitychange", sync);
    mq?.addEventListener?.("change", sync);

    return () => {
      stop();
      document.removeEventListener("visibilitychange", sync);
      mq?.removeEventListener?.("change", sync);
    };
  }, []);

  return (
    <div className="live-clock" title="Current Real-Time Date & Clock" style={{ display: "inline-flex", alignItems: "center", gap: "10px" }}>
      <span className="clock-date" style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
        <CalendarIcon size={14} /> {DATE_FORMATTER.format(time)}
      </span>
      <span className="clock-time" style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
        <ClockIcon size={14} /> {TIME_FORMATTER.format(time)}
      </span>
    </div>
  );
}
