import { useMemo, useState } from "react";
import { inp, TODAY, fmtDate } from "../constants";
import { PHASES, phaseInfo, phaseAt, phaseEnd, parseDate, analyzeExercise, phaseOverview, DELOAD_DEFAULT_PCT, DELOAD_DEFAULT_WEEKS } from "../progress";

// Settings → Training phases. Off by default; when off, nothing in the app
// changes. Phases are dated: [{ phase, start, weeks?, pct? }].
const DAY = 864e5;
const mdy = t => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()}/${String(d.getFullYear()).slice(2)}`; };

export const phaseProgress = (phases, now = Date.now()) => {
  const p = phaseAt(phases, now);
  if (!p) return null;
  const start = parseDate(p.start), end = phaseEnd(p);
  const week = Math.floor((now - start) / (7 * DAY)) + 1;
  const daysLeft = end !== null ? Math.max(0, Math.ceil((end - now) / DAY)) : null;
  return { ...p, week, daysLeft, info: phaseInfo(p.phase) };
};

export const phaseLine = pp => {
  if (!pp) return null;
  const parts = [pp.info?.verb || pp.phase];
  if (pp.phase === "deload") parts.push(`${pp.pct || DELOAD_DEFAULT_PCT}%`);
  parts.push(pp.weeks ? `week ${Math.min(pp.week, pp.weeks)} of ${pp.weeks}` : `since ${fmtDate(pp.start) || pp.start}`);
  if (pp.daysLeft !== null) parts.push(`${pp.daysLeft} day${pp.daysLeft === 1 ? "" : "s"} left`);
  return parts.join(" · ");
};

export default function PhasesCard({ on, phases = [], onToggle, onSavePhases, exerciseCatalog, bodyweights, startOverview = null }) {
  const [draft, setDraft] = useState(null); // { phase, weeks, pct }
  const [overviewOf, setOverviewOf] = useState(startOverview);
  const current = phaseProgress(phases);
  const sorted = [...phases].filter(p => p.phase !== "none").sort((a, b) => parseDate(b.start) - parseDate(a.start));

  const analyses = useMemo(() => !on ? [] : (exerciseCatalog || []).filter(e => e.log?.length)
    .map(e => ({ name: e.name, a: analyzeExercise(e, { bodyweights, phases }) })), [on, exerciseCatalog, bodyweights, phases]);

  // A phase's window ends at its length, or when the next phase started.
  // A deload pauses a phase rather than ending it, so it doesn't count as "next".
  const withEnd = p => {
    const next = [...phases].filter(x => p.phase === "deload" || x.phase !== "deload")
      .map(x => parseDate(x.start)).filter(t => t > parseDate(p.start)).sort((a, b) => a - b)[0];
    const len = phaseEnd(p);
    return { ...p, endT: Math.min(next ?? Infinity, len ?? Infinity) };
  };

  const start = () => {
    const weeksRaw = parseFloat(draft.weeks);
    const weeks = Number.isFinite(weeksRaw) ? Math.min(52, Math.max(1, Math.round(weeksRaw))) : NaN;
    const entry = { phase: draft.phase, start: TODAY(),
      ...(weeks > 0 ? { weeks } : draft.phase === "deload" ? { weeks: DELOAD_DEFAULT_WEEKS } : {}),
      ...(draft.phase === "deload" ? { pct: Math.min(95, Math.max(30, parseFloat(draft.pct) || DELOAD_DEFAULT_PCT)) } : {}) };
    // One phase per start day: starting again today replaces today's.
    onSavePhases([...phases.filter(p => p.start !== entry.start), entry]);
    setDraft(null);
  };
  const endNow = () => onSavePhases([...phases.filter(p => p.start !== TODAY()), { phase: "none", start: TODAY() }]);

  const label = { fontSize:10, color:"#bbb", fontWeight:700, display:"block", marginBottom:4 };
  const ov = overviewOf ? phaseOverview(analyses, withEnd(overviewOf)) : null;

  return (
    <div style={{ background:"#fff", border:"1.5px solid #e8e8e8", borderRadius:12, padding:16, marginBottom:12 }}>
      <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", gap:10 }}>
        <div>
          <div style={{ fontSize:13, fontWeight:700, color:"#0a0a0a" }}>Training phases</div>
          <div style={{ fontSize:11, color:"#bbb", marginTop:2, lineHeight:1.4 }}>Cut, maintain, gain or deload — so progress is read the right way for what you're doing. Optional.</div>
        </div>
        <div onClick={() => onToggle(!on)} style={{ width:44, height:24, borderRadius:12, background:on ? "#16a34a" : "#e8e8e8", position:"relative", cursor:"pointer", transition:"background .2s", flexShrink:0 }}>
          <div style={{ position:"absolute", top:3, left:on ? 22 : 3, width:18, height:18, borderRadius:"50%", background:"#fff", transition:"left .2s", boxShadow:"0 1px 3px rgba(0,0,0,0.2)" }} />
        </div>
      </div>

      {on && (
        <div style={{ marginTop:14 }}>
          <div style={{ background:"#f8f8f7", borderRadius:10, padding:"10px 12px", marginBottom:10 }}>
            <div style={{ fontSize:10, color:"#aaa", fontWeight:800, letterSpacing:"0.06em" }}>NOW</div>
            <div style={{ fontSize:14, fontWeight:800, color:"#0a0a0a", marginTop:2 }}>{current ? phaseLine(current) : "No phase running"}</div>
            {current && (
              <div style={{ display:"flex", gap:12, marginTop:6 }}>
                <button onClick={() => setOverviewOf(phases.find(p => p.start === current.start && p.phase === current.phase))} style={{ background:"none", border:"none", padding:0, color:"#2563eb", fontSize:12, fontWeight:700, cursor:"pointer", fontFamily:"inherit" }}>Overview so far</button>
                <button onClick={endNow} style={{ background:"none", border:"none", padding:0, color:"#999", fontSize:12, fontWeight:700, cursor:"pointer", fontFamily:"inherit" }}>End phase</button>
              </div>
            )}
          </div>

          <div style={label}>START A PHASE TODAY</div>
          <div style={{ display:"flex", gap:6, flexWrap:"wrap" }}>
            {PHASES.map(p => (
              <button key={p.key} onClick={() => setDraft({ phase: p.key, weeks: p.key === "deload" ? String(DELOAD_DEFAULT_WEEKS) : "", pct: String(DELOAD_DEFAULT_PCT) })}
                style={{ padding:"7px 12px", borderRadius:8, border:`1.5px solid ${draft?.phase === p.key ? "#0a0a0a" : "#e8e8e8"}`, background:draft?.phase === p.key ? "#0a0a0a" : "#fff", color:draft?.phase === p.key ? "#fff" : "#555", fontSize:12, fontWeight:800, fontFamily:"inherit", cursor:"pointer" }}>{p.label}</button>
            ))}
          </div>
          {draft && (
            <div style={{ display:"grid", gridTemplateColumns: draft.phase === "deload" ? "1fr 1fr" : "1fr", gap:8, marginTop:10 }}>
              <div>
                <label style={label}>LENGTH (WEEKS){draft.phase === "deload" ? "" : " — optional"}</label>
                <input type="number" inputMode="numeric" value={draft.weeks} onChange={e => setDraft({ ...draft, weeks: e.target.value })} placeholder={draft.phase === "deload" ? "1" : "e.g. 8 — blank = no end date"} style={inp} />
              </div>
              {draft.phase === "deload" && (
                <div>
                  <label style={label}>% OF WORKING WEIGHT</label>
                  <input type="number" inputMode="numeric" value={draft.pct} onChange={e => setDraft({ ...draft, pct: e.target.value })} placeholder="70" style={inp} />
                </div>
              )}
              <div style={{ gridColumn:"1/-1", fontSize:11, color:"#999", lineHeight:1.45 }}>
                {draft.phase === "deload"
                  ? "Each exercise will show its deload weight and an easy effort target for the week. Afterwards you're back in the phase you were in."
                  : draft.phase === "cut" ? "While cutting, small drops in strength are expected and won't be flagged; only bigger ones are."
                  : draft.phase === "maintain" ? "While maintaining, small ups and downs read as Holding."
                  : "While gaining, progress is read as usual — going up is the goal."}
              </div>
              <button onClick={start} style={{ gridColumn:"1/-1", padding:11, background:"#0a0a0a", color:"#fff", border:"none", borderRadius:10, fontFamily:"inherit", fontSize:13, fontWeight:800, cursor:"pointer" }}>
                Start {phaseInfo(draft.phase)?.label.toLowerCase()} today
              </button>
            </div>
          )}

          {sorted.length > 0 && (
            <div style={{ marginTop:14 }}>
              <div style={label}>YOUR PHASES</div>
              {sorted.slice(0, 6).map(p => {
                const w = withEnd(p);
                return (
                  <div key={p.start + p.phase} style={{ display:"flex", justifyContent:"space-between", alignItems:"center", padding:"7px 0", borderTop:"1px solid #f3f3f3" }}>
                    <div style={{ fontSize:12, color:"#333" }}>
                      <strong>{phaseInfo(p.phase)?.label}</strong>{p.phase === "deload" ? ` ${p.pct || DELOAD_DEFAULT_PCT}%` : ""} · {fmtDate(p.start) || p.start}{w.endT !== Infinity ? ` – ${mdy(w.endT - DAY)}` : " – now"}
                    </div>
                    <button onClick={() => setOverviewOf(overviewOf === p ? null : p)} style={{ background:"none", border:"none", color:"#2563eb", fontSize:11, fontWeight:700, cursor:"pointer", fontFamily:"inherit" }}>{overviewOf === p ? "Hide" : "Overview"}</button>
                  </div>
                );
              })}
            </div>
          )}

          {ov && (
            <div style={{ marginTop:12, background:"#f8f8f7", borderRadius:10, padding:"10px 12px" }}>
              <div style={{ fontSize:12, fontWeight:800, color:"#0a0a0a" }}>
                {phaseInfo(overviewOf.phase)?.label} overview · {ov.workouts} workout{ov.workouts === 1 ? "" : "s"}{ov.avgRating ? ` · avg rating ${ov.avgRating.toFixed(1)}/5` : ""}
              </div>
              <div style={{ fontSize:10, color:"#999", margin:"3px 0 6px" }}>First → last session of each exercise in this phase. Highlighted: falling faster than 1% a week.</div>
              {ov.rows.length === 0 && <div style={{ fontSize:11, color:"#888" }}>Not enough sessions in this phase yet.</div>}
              {ov.rows.map(r => (
                <div key={r.name} style={{ display:"flex", justifyContent:"space-between", gap:8, padding:"4px 6px", borderRadius:6, background:r.fast ? "#fee2e2" : "transparent", fontSize:11 }}>
                  <span style={{ color:"#333", fontWeight:600 }}>{r.name} <span style={{ color:"#aaa", fontWeight:500 }}>· {r.sessions}</span></span>
                  <span style={{ color:r.change < 0 ? "#b91c1c" : "#15803d", fontWeight:800, whiteSpace:"nowrap" }}>
                    {r.change !== null ? `${r.change >= 0 ? "+" : ""}${(r.change * 100).toFixed(1)}%` : "—"}
                    {r.rate !== null ? <span style={{ color:"#888", fontWeight:600 }}> · {(r.rate * 100).toFixed(1)}%/wk</span> : ""}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
