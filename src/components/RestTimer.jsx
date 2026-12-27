import { useEffect, useRef, useState } from "react";

// Rest timer for between sets. Tap a preset to start; tap the countdown to
// pause/resume; ✕ clears. Vibrates (and beeps where allowed) at zero.
// Purely local — nothing is saved.
const PRESETS = [60, 90, 120, 180];
const fmt = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

export default function RestTimer() {
  const [left, setLeft] = useState(null); // seconds remaining, null = idle
  const [running, setRunning] = useState(false);
  const endAt = useRef(null);

  useEffect(() => {
    if (!running) return;
    const tick = () => {
      const remain = Math.max(0, Math.round((endAt.current - Date.now()) / 1000));
      setLeft(remain);
      if (remain <= 0) {
        setRunning(false);
        try { navigator.vibrate?.([200, 100, 200]); } catch {}
        try {
          const ctx = new (window.AudioContext || window.webkitAudioContext)();
          const osc = ctx.createOscillator(), gain = ctx.createGain();
          osc.connect(gain); gain.connect(ctx.destination);
          osc.frequency.value = 880; gain.gain.value = 0.08;
          osc.start(); osc.stop(ctx.currentTime + 0.35);
        } catch {}
      }
    };
    tick();
    const id = setInterval(tick, 250);
    return () => clearInterval(id);
  }, [running]);

  const start = secs => { endAt.current = Date.now() + secs * 1000; setLeft(secs); setRunning(true); };
  const toggle = () => {
    if (left === null) return;
    if (running) { setRunning(false); }
    else if (left > 0) { endAt.current = Date.now() + left * 1000; setRunning(true); }
  };
  const clear = () => { setRunning(false); setLeft(null); };

  return (
    <div style={{ display:"flex", alignItems:"center", gap:6, marginBottom:10 }}>
      <span style={{ fontSize:10, fontWeight:800, color:"#aaa", letterSpacing:"0.06em" }}>REST</span>
      {PRESETS.map(s => (
        <button key={s} onClick={() => start(s)} style={{ padding:"5px 9px", background:"#f5f5f5", border:"1.5px solid #e8e8e8", borderRadius:999, fontSize:11, fontWeight:700, color:"#555", fontFamily:"inherit", cursor:"pointer" }}>
          {fmt(s)}
        </button>
      ))}
      {left !== null && (
        <>
          <button onClick={toggle} title={running ? "Pause" : "Resume"} style={{ padding:"5px 12px", background:left === 0 ? "#16a34a" : "#0a0a0a", border:"none", borderRadius:999, fontSize:13, fontWeight:900, color:"#fff", fontFamily:"inherit", cursor:"pointer", minWidth:64 }}>
            {left === 0 ? "✓ Go" : `${fmt(left)}${running ? "" : " ❚❚"}`}
          </button>
          <button onClick={clear} aria-label="Clear timer" style={{ background:"none", border:"none", color:"#bbb", fontSize:14, cursor:"pointer", padding:2 }}>✕</button>
        </>
      )}
    </div>
  );
}
