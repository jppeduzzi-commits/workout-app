import { useState } from "react";
import { inp } from "../constants";
import { BW_LEVELS, bwLevel } from "../utils";

// The weight cell of a set: a BW toggle, then either the weight input or —
// for a bodyweight set — how hard it was (Easy / Medium / Standard / Hard) plus an
// optional short name for that version ("Feet on box"). Bodyweight exercises
// use BWLevelCell instead (level chip + weight box, no BW button).
export default function BWPicker({ bw, level, variation, weight, onToggleBW, onWeight, onPick, saved = [], readOnly, bg, border, weightHint }) {
  const [naming, setNaming] = useState(false);
  const lv = bwLevel(level);
  // The set's own name always shows at the set's level, even if it was
  // logged at a different level before.
  const options = variation
    ? [{ name: variation, level }, ...saved.filter(x => x.name.toLowerCase() !== variation.toLowerCase())]
    : saved;
  const small = { ...inp, padding:"5px 7px", fontSize:12, minWidth:0 };

  const onSelect = v => {
    if (v === "__name__") return setNaming(true);
    if (v === "__clear__") return onPick(level, null);

    const [lvl, ...rest] = v.split("|");
    const name = rest.join("|") || null;
    onPick(lvl || null, name);
    // Two steps: a bare level is chosen first, then you're asked what to
    // call it (optional — leave it blank to keep just the level). A saved
    // name already carries its level, so it needs no second step.
    if (lvl && !name) setNaming(true);
  };

  return (
    <div style={{ display:"flex", gap:4, minWidth:0 }}>
      <button disabled={readOnly} onClick={onToggleBW} style={{ padding:"4px 6px", fontSize:11, fontWeight:800, background:bw?"#2563eb":"#f8f8f8", color:bw?"#fff":"#888", border:`1.5px solid ${bw?"#2563eb":"#e8e8e8"}`, borderRadius:5, cursor:"pointer", flexShrink:0, fontFamily:"inherit" }}>BW</button>
      {!bw ? (
        <input disabled={readOnly} value={weight || ""} onChange={e => onWeight(e.target.value)} placeholder={weightHint ? `~${weightHint}` : "lbs"} style={{ ...small, background:bg, border }} />
      ) : naming ? (
        <input autoFocus maxLength={18} defaultValue={variation || ""} placeholder={`${lv ? lv.short : ""} · name (optional)`}
          onBlur={e => { onPick(level, e.target.value.trim() || null); setNaming(false); }}
          onKeyDown={e => { if (e.key === "Enter") e.target.blur(); }}
          style={{ ...small, fontWeight:700, background: lv ? lv.bg : bg, color: lv ? lv.color : undefined, border:`1.5px solid ${lv ? lv.color : "#e8e8e8"}` }} />
      ) : (
        <select disabled={readOnly} value={level ? `${level}|${variation || ""}` : ""} onChange={e => onSelect(e.target.value)}
          style={{ ...small, padding:"5px 3px", fontSize:11, fontWeight:700, cursor:"pointer", appearance:"none", WebkitAppearance:"none", textOverflow:"ellipsis",
            background: lv ? lv.bg : bg, color: lv ? lv.color : "#999", border:`1px solid ${lv ? lv.border : "#e8e8e8"}` }}>
          <option value="">Level…</option>
          {BW_LEVELS.map(l => <option key={l.key} value={`${l.key}|`}>{l.name}</option>)}
          {options.length > 0 && (
            <optgroup label="Your names">
              {options.map(o => <option key={o.name} value={`${o.level || "standard"}|${o.name}`}>{o.name} ({bwLevel(o.level || "standard").name})</option>)}
            </optgroup>
          )}
          {level && <option value="__name__">✎ {variation ? "Rename" : "Name"} this…</option>}
          {variation && <option value="__clear__">✕ Remove name</option>}
        </select>
      )}
    </div>
  );
}
