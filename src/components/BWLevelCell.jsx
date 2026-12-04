import { useState } from "react";
import { inp } from "../constants";
import { BW_LEVELS, bwLevel } from "../utils";

// Weight cell for bodyweight exercises (rows, push-ups, pull-ups, dips…):
// a level chip + a weight box. Empty weight = bodyweight only; a number =
// added weight (vest, belt). No BW button. Tapping the chip opens a row of
// levels right there; one tap picks and closes.
export default function BWLevelCell({ level, variation, weight, saved = [], onLevel, onWeight, readOnly, bg, border, startPicking = false }) {
  const [picking, setPicking] = useState(startPicking);
  const [naming, setNaming] = useState(false);
  const lv = bwLevel(level);
  const small = { ...inp, padding:"5px 7px", fontSize:12, minWidth:0 };
  const chipText = variation || (lv ? lv.short : "Level");

  if (naming) {
    return (
      <input autoFocus maxLength={18} defaultValue={variation || ""} placeholder={`${lv ? lv.short : ""} · name it`}
        onBlur={e => { onLevel(level || "standard", e.target.value.trim() || null); setNaming(false); }}
        onKeyDown={e => { if (e.key === "Enter") e.target.blur(); }}
        style={{ ...small, fontWeight:700, background: lv ? lv.bg : bg, border:`1.5px solid ${lv ? lv.color : "#e8e8e8"}` }} />
    );
  }

  if (picking) {
    // Inline chooser over the cell's row space; picks close it.
    const pick = (l, v = null) => { onLevel(l, v); setPicking(false); };
    return (
      <div style={{ position:"relative", minWidth:0 }}>
        <div onClick={() => setPicking(false)} style={{ position:"fixed", inset:0, zIndex:40 }} />
        <div style={{ position:"absolute", left:0, top:-4, zIndex:41, background:"#fff", border:"1px solid #e5e5e5", borderRadius:10, boxShadow:"0 6px 20px rgba(0,0,0,0.12)", padding:6, display:"flex", flexWrap:"wrap", gap:4, width:236 }}>
          {BW_LEVELS.map(l => (
            <button key={l.key} onClick={() => pick(l.key)} style={{ padding:"6px 9px", borderRadius:8, border:`1.5px solid ${level === l.key && !variation ? l.color : l.border}`, background:l.bg, color:l.color, fontSize:12, fontWeight:800, fontFamily:"inherit", cursor:"pointer" }}>{l.short}</button>
          ))}
          {saved.slice(0, 4).map(o => {
            const ol = bwLevel(o.level || "standard");
            return (
              <button key={o.name} onClick={() => pick(o.level || "standard", o.name)} style={{ padding:"6px 9px", borderRadius:8, border:`1px solid ${ol.border}`, background:"#fff", color:ol.color, fontSize:11, fontWeight:700, fontFamily:"inherit", cursor:"pointer" }}>{o.name}</button>
            );
          })}
          <button onClick={() => { setPicking(false); setNaming(true); }} style={{ padding:"6px 9px", borderRadius:8, border:"1px dashed #ccc", background:"#fff", color:"#777", fontSize:11, fontWeight:700, fontFamily:"inherit", cursor:"pointer" }}>✎ Name…</button>
        </div>
        <div style={{ ...small, visibility:"hidden" }}>·</div>
      </div>
    );
  }

  return (
    <div style={{ display:"flex", gap:4, minWidth:0 }}>
      <button disabled={readOnly} onClick={() => setPicking(true)}
        style={{ padding:"4px 6px", fontSize:11, fontWeight:800, borderRadius:5, cursor:"pointer", flexShrink:0, fontFamily:"inherit", maxWidth:64, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap",
          background: lv ? lv.bg : "#f8f8f8", color: lv ? lv.color : "#999", border:`1.5px solid ${lv ? lv.border : "#e8e8e8"}` }}>
        {chipText}
      </button>
      <input disabled={readOnly} value={weight || ""} onChange={e => onWeight(e.target.value)} placeholder="BW" inputMode="decimal"
        style={{ ...small, background:bg, border }} />
    </div>
  );
}
