import { useState } from "react";

// Small session-by-session chart for Performance Analysis.
//   points:  [{ key, t, value, color?, hollow?, title, axis?, lines: [] }]
//   rolling: [{ t, value }]  — optional trailing average, drawn as a line
//   legend:  [{ label, color, hollow?, line? }]
//   bands:   [{ from, to, label, color }] — training phases, shaded behind
// One y-axis. Tap/hover a dot to see that session's top set below the plot
// (kept out of the plot so it never overflows on a phone).
const W = 320, H = 150, PAD = { l: 34, r: 10, t: 10, b: 22 };
const INK = "#0a0a0a", MUTED = "#8a8a85", GRID = "#ededeb", SURFACE = "#ffffff";

export default function ProgressChart({ points, rolling, legend, bands, formatY = v => Math.round(v) }) {
  const [sel, setSel] = useState(points.length - 1);
  if (!points.length) return null;
  const cur = points[Math.min(sel, points.length - 1)];

  const ts = points.map(p => p.t);
  const vals = [...points.map(p => p.value), ...(rolling || []).map(p => p.value)];
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (hi === lo) { lo -= 1; hi += 1; }
  const padY = (hi - lo) * 0.12;
  lo -= padY; hi += padY;
  const t0 = Math.min(...ts), t1 = Math.max(...ts);
  const x = t => (t1 === t0 ? (PAD.l + W - PAD.r) / 2 : PAD.l + (t - t0) / (t1 - t0) * (W - PAD.l - PAD.r));
  const y = v => PAD.t + (1 - (v - lo) / (hi - lo)) * (H - PAD.t - PAD.b);
  // Round-number gridlines (1, 2, 5 × 10ⁿ) so a dot on a line reads true.
  const raw = (hi - lo) / 3;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 5, 10].map(m => m * mag).find(st => st >= raw) || 10 * mag;
  const ticks = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) ticks.push(v);

  return (
    <div>
      {legend?.length > 0 && (
        <div style={{ display:"flex", flexWrap:"wrap", gap:"4px 12px", marginBottom:6 }}>
          {legend.map(l => (
            <span key={l.label} style={{ display:"inline-flex", alignItems:"center", gap:5, fontSize:10, color:"#666", fontWeight:600 }}>
              {l.line
                ? <span style={{ width:14, height:2, background:l.color, borderRadius:1 }} />
                : <span style={{ width:8, height:8, borderRadius:"50%", background:l.hollow ? SURFACE : l.color, border:`2px solid ${l.color}`, boxSizing:"border-box" }} />}
              {l.label}
            </span>
          ))}
        </div>
      )}
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width:"100%", height:"auto", display:"block", touchAction:"manipulation" }} role="img" aria-label="Progress by session">
        {(bands || []).map((b, i) => {
          const x0 = Math.max(PAD.l, x(Math.max(b.from, t0))), x1 = Math.min(W - PAD.r, x(Math.min(b.to, t1)));
          if (!(x1 > x0) && !(t1 === t0)) return null;
          return (
            <g key={"band" + i}>
              <rect x={x0} y={PAD.t} width={Math.max(2, x1 - x0)} height={H - PAD.t - PAD.b} fill={b.color} />
              <text x={x0 + 3} y={PAD.t + 9} fontSize="8" fontWeight="700" fill="#8a8a85">{b.label}</text>
            </g>
          );
        })}
        {ticks.map((v, i) => (
          <g key={i}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} stroke={GRID} strokeWidth="1" />
            <text x={PAD.l - 5} y={y(v) + 3} textAnchor="end" fontSize="9" fill={MUTED}>{formatY(v)}</text>
          </g>
        ))}
        <text x={x(t0)} y={H - 6} textAnchor="start" fontSize="9" fill={MUTED}>{points[0].axis || points[0].title}</text>
        {points.length > 1 && <text x={x(t1)} y={H - 6} textAnchor="end" fontSize="9" fill={MUTED}>{points[points.length - 1].axis || points[points.length - 1].title}</text>}

        {rolling?.length > 1 && (
          <polyline fill="none" stroke={MUTED} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round"
            points={rolling.map(p => `${x(p.t)},${y(p.value)}`).join(" ")} />
        )}

        <line x1={x(cur.t)} x2={x(cur.t)} y1={PAD.t} y2={H - PAD.b} stroke={GRID} strokeWidth="1" strokeDasharray="2 2" />
        {points.map((p, i) => {
          const c = p.color || "#2a78d6";
          const on = i === sel;
          return (
            <g key={p.key} onClick={() => setSel(i)} onMouseEnter={() => setSel(i)} style={{ cursor:"pointer" }}>
              <circle cx={x(p.t)} cy={y(p.value)} r={(on ? 6 : 4.5) + 2} fill={SURFACE} />
              <circle cx={x(p.t)} cy={y(p.value)} r={on ? 6 : 4.5} fill={p.hollow ? SURFACE : c} stroke={on ? INK : c} strokeWidth="2" />
              <circle cx={x(p.t)} cy={y(p.value)} r="13" fill="transparent" />
            </g>
          );
        })}
      </svg>
      <div style={{ background:"#f8f8f7", borderRadius:8, padding:"7px 10px", marginTop:6, minHeight:34 }}>
        <div style={{ fontSize:12, fontWeight:800, color:INK }}>{cur.title}</div>
        {cur.lines.map((l, i) => <div key={i} style={{ fontSize:11, color:"#555", marginTop:1 }}>{l}</div>)}
      </div>
    </div>
  );
}

// Chart colors per bodyweight level — validated categorical slots (the
// picker's own level colors fail CVD separation as chart marks). Levels are
// always named in the legend and tooltip, never told apart by color alone.
export const LEVEL_CHART_COLORS = { standard: "#2a78d6", easy: "#eb6834", medium: "#1baf7a", hard: "#eda100", unlabeled: "#8a8a85" };
