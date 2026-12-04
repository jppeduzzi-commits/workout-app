import { useState } from "react";
import { inp } from "../constants";
import { BW_LEVELS, bwLevel } from "../utils";

// The weight cell of a set: a BW toggle, then either the weight input or —
// for a bodyweight set — how hard it was (Easy / Medium / Standard / Hard) plus an
// optional short name for that version ("Feet on box"), plus optional added
// weight (vest, belt) — compared only against the same level + added weight.
export default function BWPicker({ bw, level, variation, weight, addedWeight, onToggleBW, onWeight, onPick, onAdded, saved = [], readOnly, bg, border }) {
  const [naming, setNaming] = useState(false);
  const [adding, setAdding] = useState(false);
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
    if (v === "__add__") return setAdding(true);
    if (v === "__noadd__") return onAdded?.(null);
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
        <input disabled={readOnly} value={weight || ""} onChange={e => onWeight(e.target.value)} placeholder="lbs" style={{ ...small, background:bg, border }} />
      ) : adding ? (
        <input autoFocus type="number" inputMode="decimal" defaultValue={addedWeight || ""} placeholder="+ lbs added"
          onBlur={e => { const n = parseFloat(e.target.value); onAdded?.(n > 0 ? String(n) : null); setAdding(false); }}
          onKeyDown={e => { if (e.key === "Enter") e.target.blur(); }}
          style={{ ...small, fontWeight:700, background:bg, border:"1.5px solid #0a0a0a" }} />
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
          {level && onAdded && <option value="__add__">＋ {addedWeight ? `Change added weight (+${addedWeight})` : "Add weight (vest, belt)"}…</option>}
          {addedWeight && onAdded && <option value="__noadd__">✕ Remove added weight</option>}
        </select>
      )}
      {bw && !adding && addedWeight && (
        <span style={{ alignSelf:"center", fontSize:11, fontWeight:800, color:"#0a0a0a", flexShrink:0 }}>+{addedWeight}</span>
      )}
    </div>
  );
}
