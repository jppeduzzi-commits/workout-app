import { useState, useMemo } from "react";
import { calc1RM, calcNextSession, effortToRIR, bwLabel, bwLevel, bwLevelIndex } from "../utils";
import { PCTS, TRACK, fmtDate, parseDateStr, inp } from "../constants";
import { analyzeExercise, bestScoreOf, bodyweightAt, loadText, parseDate, phaseEnd, phaseInfo, positionText, statusText, STATUS_COLORS, ZONE_LABELS, ROLLING_WINDOW, MIN_SESSIONS } from "../progress";
import ProgressChart, { LEVEL_CHART_COLORS } from "./ProgressChart";
import StatusDetails from "./StatusDetails";
import { ratingLabel } from "../ratings";

export default function AnalysisScreen({ ex, log, bodyweights, phases, onBack }) {
  const [tab, setTab] = useState("prs");
  const [calcWeight, setCalcWeight] = useState("");
  const [calcReps, setCalcReps] = useState("");
  const [showStatus, setShowStatus] = useState(false);
  const calcResult = calc1RM(calcWeight, calcReps, 1);

  const track = TRACK.find(t => t.key === ex.trackingType) || TRACK[0];
  const isCompound   = ex.exType === "compound";
  const isIsolation  = ex.exType === "isolation";
  const isCarries    = ex.exType === "carries";
  const isPlyometric = ex.exType === "plyometric";
  const isReps       = ex.trackingType === "reps";
  const pairWithReps = !!track.pairWithReps;
  const showPercentages = isReps && (!ex.exType || isCompound || isIsolation);

  const sortedLog = [...(log || [])].sort((a, b) => (parseDateStr(a.date)?.getTime() || 0) - (parseDateStr(b.date)?.getTime() || 0));

  const numericSets = [];
  sortedLog.forEach(entry => {
    if (!entry?.sets) return;
    entry.sets.forEach(set => {
      const effRir = effortToRIR(set);
      if (pairWithReps) {
        if (set.perf && set.reps) {
          numericSets.push({ date:entry.date, weight: set.bw ? null : (parseFloat(set.weight) || null), bw: !!set.bw, level: set.level || null, variation: set.variation || null, value: set.perf, reps: parseFloat(set.reps), rir: set.rir, rpe: set.rpe, effRir });
        }
      } else if (!set.bw && set.weight && set.perf) {
        numericSets.push({ date:entry.date, weight:parseFloat(set.weight), reps:parseFloat(set.perf), rir: set.rir, rpe: set.rpe, effRir });
      }
    });
  });

  // Session-by-session progress (docs/progression-spec.md): RIR-adjusted
  // Epley best set per session, and bodyweight best reps per level. The
  // best-set and working-weight cards below use the same scoring.
  // Memoized: tab switches and typing in the calculator re-render this
  // screen, and none of them change the history.
  const prog = useMemo(() => analyzeExercise({ name: ex.name, trackingType: ex.trackingType, bodyweightMode: ex.bodyweightMode, log }, { bodyweights, phases }), [ex.name, ex.trackingType, ex.bodyweightMode, log, bodyweights, phases]);
  // Training phases shaded behind the chart (each ends at its length or the next phase).
  const PHASE_TINT = { cut: "#fdf3e3", maintain: "#f1f3f5", gain: "#e8f6ec", deload: "#efebfb" };
  const phaseBands = (() => {
    const list = [...(phases || [])].filter(p => parseDate(p.start) !== null).sort((a, b) => parseDate(a.start) - parseDate(b.start));
    // A deload pauses the phase around it, so other phases run past it; deload
    // bands are drawn last, on top.
    return list.map(p => {
      if (p.phase === "none") return null;
      const from = parseDate(p.start);
      const next = list.filter(x => (p.phase === "deload" || x.phase !== "deload") && parseDate(x.start) > from).map(x => parseDate(x.start))[0];
      const to = Math.min(next ?? Infinity, phaseEnd(p) ?? Infinity, Date.now());
      return { from, to, label: phaseInfo(p.phase)?.label || p.phase, color: PHASE_TINT[p.phase] || "#f3f3f3", deload: p.phase === "deload" };
    }).filter(Boolean).sort((a, b) => (a.deload ? 1 : 0) - (b.deload ? 1 : 0));
  })();
  // Added-weight lifts with a body weight on file score body + added weight.
  const scoredSets = prog.combinedBodyweight
    ? prog.weightedSeries.map(p => ({ ...p.top, date: p.date }))
    : prog.sessions.flatMap(sess => sess.sets.filter(x => x.kind === "weighted").map(x => ({ ...x, date: sess.date })));
  const bestOf = list => list.reduce((b, x) => (!b || x.score > b.score ? x : b), null);

  let bestSet = null, best1RM = 0, maxSet = null;
  if (isReps) {
    // All-time best by the progress score; named by its zone, never "1RM"
    // above 8 reps-plus-RIR.
    bestSet = bestOf(scoredSets);
    // Percent targets only make sense off a true estimated max: the best set
    // in the Est. 1RM zone. Added-load sets ignore the body, so none there.
    maxSet = prog.addedLoad ? null : bestOf(scoredSets.filter(x => x.zone === "est1rm"));
    best1RM = maxSet ? Math.round(maxSet.score) : 0;
  } else if (pairWithReps) {
    // Rank by the paired metric itself (e.g. broad jump distance), not weight —
    // most exercises tracked this way are bodyweight, so weight isn't a useful signal.
    numericSets.forEach(s => {
      const val = parseFloat(s.value) || 0;
      const bestVal = bestSet ? (parseFloat(bestSet.value) || 0) : -Infinity;
      if (val > bestVal || (val === bestVal && s.reps > (bestSet?.reps || 0))) bestSet = s;
    });
  } else {
    // No 1RM math for non-reps tracking — just surface the highest-effort set for display.
    numericSets.forEach(s => {
      if (!bestSet || (s.weight * s.reps) > (bestSet.weight * bestSet.reps)) bestSet = s;
    });
  }

  // Bodyweight sets grouped by level and your name for them, with
  // the best reps for each, in level order (Standard, Easy, Medium, Hard).
  const bwProgress = [];
  if (isReps && !pairWithReps) {
    const byVar = {};
    sortedLog.forEach(entry => (entry?.sets || []).forEach(set => {
      const reps = parseFloat(set.perf);
      if (!set.bw || !(reps > 0)) return;
      const key = `${set.level || ""}|${(set.variation || "").toLowerCase()}`;
      const cur = byVar[key] || (byVar[key] = { key, level:set.level || null, name:set.variation || bwLevel(set.level)?.name || "Bodyweight", best:0, bestDate:null, sets:0, lastDate:null });
      cur.sets++; cur.lastDate = entry.date;
      if (reps >= cur.best) { cur.best = reps; cur.bestDate = entry.date; }
    }));
    bwProgress.push(...Object.values(byVar).sort((a, b) => bwLevelIndex(a.level) - bwLevelIndex(b.level) || a.name.localeCompare(b.name)));
  }

  const hasProg = prog.weightedSeries.length > 0 || prog.bodyweightSeries.length > 0;
  const lbs = n => (Math.round(n * 10) / 10).toString();
  const weightedPoints = prog.weightedSeries.map(p => ({
    key: p.date, t: p.t, value: p.score, hollow: p.top.estimated,
    title: fmtDate(p.date) || p.date, axis: p.date,
    lines: [
      `Top set: ${p.top.bodyLbs ? loadText(p.top) : `${lbs(p.top.weight)}lbs × ${p.top.reps}`} @ RIR ${p.top.rir}${p.top.estimated ? " (est.)" : ""}`,
      `${ZONE_LABELS[p.top.zone]}: ${Math.round(p.score)}`,
      ...((p.dayKey || p.groupPos) ? [[p.dayKey, positionText(p.groupPos, p.group)].filter(Boolean).join(" · ")] : []),
      ...(p.rating ? [`Rated ${p.rating}/5 · ${ratingLabel(p.rating)}`] : []),
      ...(p.notes || []).map(n => `Note: "${n}"`),
    ],
  }));
  const bwPoints = prog.bodyweightSeries.map(p => ({
    key: p.date, t: p.t, value: p.reps, color: LEVEL_CHART_COLORS[p.top.level] || LEVEL_CHART_COLORS.unlabeled,
    title: fmtDate(p.date) || p.date, axis: p.date,
    lines: [
      ...Object.values(p.levels).map(x => `${x.reps} reps · ${bwLevel(x.level)?.name || "No level"}${x.variation ? ` (${x.variation})` : ""}${x.added ? ` +${x.added} lbs` : ""}`),
      ...(p.rating ? [`Rated ${p.rating}/5 · ${ratingLabel(p.rating)}`] : []),
      ...(p.notes || []).map(n => `Note: "${n}"`),
    ],
  }));
  const bwLevelsSeen = [...new Set(prog.bodyweightSeries.map(p => p.top.level))];

  const nextSession = calcNextSession(sortedLog[sortedLog.length - 1]?.sets, ex);
  const recent = sortedLog.slice(-5).reverse();

  return (
    <div style={{ fontFamily:"Barlow,sans-serif", display:"flex", flexDirection:"column", minHeight:"100dvh", background:"#f5f5f5" }}>
      <div style={{ display:"flex", alignItems:"center", gap:10, padding:"14px 16px", borderBottom:"1px solid #e8e8e8", background:"#fff", position:"sticky", top:0 }}>
        <button onClick={onBack} style={{ background:"none", border:"none", color:"#bbb", fontSize:22, cursor:"pointer", padding:0 }}>←</button>
        <div>
          <div style={{ fontSize:16, fontWeight:900, color:"#0a0a0a" }}>Performance Analysis</div>
          <div style={{ fontSize:11, color:"#bbb" }}>{ex.name} · <span style={{ textTransform:"capitalize" }}>{ex.exType || "—"}</span></div>
        </div>
      </div>

      <div style={{ display:"flex", gap:6, padding:"10px 14px", background:"#fff", borderBottom:"1px solid #e8e8e8", flexShrink:0 }}>
        {[{k:"prs",l:"PR Board"},{k:"calc",l:"1RM Calculator"}].map(t => (
          <button key={t.k} onClick={() => setTab(t.k)} style={{ padding:"6px 14px", background:tab===t.k?"#0a0a0a":"#f5f5f5", color:tab===t.k?"#fff":"#888", border:`1.5px solid ${tab===t.k?"#0a0a0a":"#e8e8e8"}`, borderRadius:8, fontSize:12, fontWeight:700, fontFamily:"inherit", cursor:"pointer" }}>{t.l}</button>
        ))}
      </div>

      <div style={{ flex:1, padding:16, overflowY:"auto" }}>
        {tab === "calc" ? (
          <div>
            <div style={{ background:"#fff", border:"1.5px solid #e8e8e8", borderRadius:14, padding:16, marginBottom:14 }}>
              <div style={{ fontSize:10, color:"#bbb", letterSpacing:"0.1em", textTransform:"uppercase", marginBottom:12 }}>Enter a set · {ex.name}</div>
              <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:10, marginBottom:4 }}>
                <div>
                  <label style={{ fontSize:10, color:"#bbb", fontWeight:700, display:"block", marginBottom:6 }}>WEIGHT (lbs)</label>
                  <input value={calcWeight} onChange={e=>setCalcWeight(e.target.value)} placeholder="e.g. 225" type="number" style={{ ...inp, fontSize:18, fontWeight:800, padding:"10px 12px" }} />
                </div>
                <div>
                  <label style={{ fontSize:10, color:"#bbb", fontWeight:700, display:"block", marginBottom:6 }}>REPS</label>
                  <input value={calcReps} onChange={e=>setCalcReps(e.target.value)} placeholder="e.g. 7" type="number" style={{ ...inp, fontSize:18, fontWeight:800, padding:"10px 12px" }} />
                </div>
              </div>
              <div style={{ fontSize:10, color:"#bbb", marginTop:6 }}>Uses Epley formula · assumes ~1 rep in reserve</div>
            </div>

            {calcResult ? (
              <div>
                <div style={{ background:"#0a0a0a", borderRadius:14, padding:"16px 18px", marginBottom:14, display:"flex", justifyContent:"space-between", alignItems:"center" }}>
                  <div>
                    <div style={{ fontSize:10, color:"#666", letterSpacing:"0.1em", textTransform:"uppercase", marginBottom:4 }}>Estimated 1RM</div>
                    <div style={{ fontSize:11, color:"#555" }}>{calcWeight}lbs × {calcReps} reps</div>
                  </div>
                  <div style={{ fontSize:36, fontWeight:900, color:"#fff" }}>{calcResult}<span style={{ fontSize:16, color:"#888" }}>lbs</span></div>
                </div>
                <div style={{ background:"#fff", border:"1.5px solid #e8e8e8", borderRadius:14, padding:16 }}>
                  <div style={{ fontSize:10, color:"#bbb", letterSpacing:"0.1em", textTransform:"uppercase", marginBottom:12 }}>Working weight targets</div>
                  <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:8 }}>
                    {[95,90,85,80,75,70,65].map(pct => (
                      <div key={pct} style={{ background:"#f5f5f5", borderRadius:10, padding:"12px 14px", display:"flex", justifyContent:"space-between", alignItems:"center" }}>
                        <span style={{ fontSize:13, color:"#888", fontWeight:700 }}>{pct}%</span>
                        <span style={{ fontSize:16, fontWeight:800, color:"#0a0a0a" }}>{Math.round(calcResult * pct / 100)}<span style={{ fontSize:11, color:"#bbb", fontWeight:600 }}>lbs</span></span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div style={{ textAlign:"center", padding:"40px 20px", color:"#bbb" }}>
                <div style={{ fontSize:36, marginBottom:8 }}>🧮</div>
                <div style={{ fontSize:13 }}>Enter a weight and reps above to calculate your estimated 1RM and percentage targets for {ex.name}.</div>
              </div>
            )}
          </div>
        ) : !bestSet && bwProgress.length === 0 && !hasProg ? (
          <div style={{ textAlign:"center", padding:"60px 20px", color:"#bbb" }}>
            <div style={{ fontSize:40, marginBottom:12 }}>📊</div>
            <div style={{ fontSize:15, fontWeight:700, color:"#888", marginBottom:8 }}>No data yet</div>
            <div style={{ fontSize:13 }}>Log {ex.name} with weight and reps to see your analysis.</div>
          </div>
        ) : (
          <>
            {hasProg && (
              <div style={{ background:"#fff", border:"1.5px solid #e8e8e8", borderRadius:14, padding:16, marginBottom:14 }}>
                <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", gap:8, marginBottom:10 }}>
                  <div style={{ fontSize:10, color:"#bbb", letterSpacing:"0.1em", textTransform:"uppercase" }}>Progress by session</div>
                  {prog.status
                    ? <button onClick={() => setShowStatus(v => !v)} style={{ fontSize:11, fontWeight:800, padding:"3px 8px", borderRadius:6, border:"none", cursor:"pointer", fontFamily:"inherit", color:STATUS_COLORS[prog.status.dir].color, background:STATUS_COLORS[prog.status.dir].bg }}>{statusText(prog.status)} {showStatus ? "▴" : "▾"}</button>
                    : <span style={{ fontSize:10, color:"#bbb" }}>{prog.addedLoad && !prog.combinedBodyweight && prog.sessions[prog.sessions.length - 1]?.top ? "Add body weight in Settings for a status" : `Status after ${MIN_SESSIONS + 1} sessions`}</span>}
                </div>

                <div style={{ fontSize:11, color:"#888", marginTop:-4, marginBottom:10 }}>
                  {weightedPoints.length > 0 ? "Your best set each session, turned into one comparable score." : "Your best reps each session."}
                  {prog.status && " Tap the badge for the numbers."}
                  {prog.days && <div style={{ marginTop:4, color:"#555" }}>Done on {prog.days.join(" and ")} — each session is compared with others at the same muscle-group position.</div>}
                  {prog.rate ? <div style={{ marginTop:4, color:"#555", fontWeight:700 }}>
                    Trend: {prog.rate.pctPerWeek >= 0 ? "+" : ""}{(prog.rate.pctPerWeek * 100).toFixed(1)}% per week {prog.rate.during ? `while ${phaseInfo(prog.rate.during)?.verb.toLowerCase()}` : "over the last 6 weeks"} <span style={{ fontWeight:500, color:"#999" }}>({prog.rate.n} sessions, {prog.rate.from}–{prog.rate.to})</span>
                  </div> : <div style={{ marginTop:4, color:"#999" }}>
                    Trend (%/week) appears after 3 sessions {phases?.length ? "in the current phase" : "in the last 6 weeks"} — keep logging and it'll show here.
                  </div>}
                </div>
                {showStatus && prog.status && <div style={{ marginBottom:12 }}><StatusDetails status={prog.status} /></div>}

                {weightedPoints.length > 0 && (
                  <div style={{ marginBottom: bwPoints.length ? 16 : 0 }}>
                    {bwPoints.length > 0 && <div style={{ fontSize:12, fontWeight:800, color:"#0a0a0a", marginBottom:6 }}>Weighted</div>}
                    <ProgressChart points={weightedPoints} bands={phaseBands}
                      rolling={prog.weightedSeries.map(p => ({ t: p.t, value: p.rolling }))}
                      legend={[
                        { label: "Best set each session", color: "#2a78d6" },
                        { label: `${ROLLING_WINDOW}-session average`, color: "#8a8a85", line: true },
                        ...(weightedPoints.some(p => p.hollow) ? [{ label: "RIR estimated", color: "#2a78d6", hollow: true }] : []),
                      ]} />
                  </div>
                )}

                {bwPoints.length > 0 && (
                  <div>
                    <div style={{ fontSize:12, fontWeight:800, color:"#0a0a0a", marginBottom:6 }}>{weightedPoints.length ? "Bodyweight · best reps" : "Best reps each session"}</div>
                    <ProgressChart points={bwPoints} bands={phaseBands}
                      legend={bwLevelsSeen.length > 1 || bwLevelsSeen[0] !== "unlabeled"
                        ? bwLevelsSeen.map(l => ({ label: bwLevel(l)?.name || "No level", color: LEVEL_CHART_COLORS[l] || LEVEL_CHART_COLORS.unlabeled }))
                        : []} />
                  </div>
                )}

                <div style={{ fontSize:10, color:"#aaa", marginTop:10, lineHeight:1.5 }}>
                  {prog.addedLoad && !prog.combinedBodyweight && weightedPoints.length > 0 && <>Weighted sets here count only the added weight, not your body, so they're charted without a status — add your body weight in Settings to fix that. </>}
                  {prog.combinedBodyweight && <>Counts your body weight ({prog.currentBodyLbs} lbs now, from Settings) plus any added weight, so bodyweight and weighted sessions compare. </>}
                  {weightedPoints.length > 0 && <>Score = weight × (1 + (reps + RIR) ÷ 30), using each session's best set. Called "Est. 1RM" up to 8 reps-plus-RIR, "Performance" above that — only compare it within this exercise. </>}
                  Status compares your last session with the middle of the 3 before it.
                </div>
              </div>
            )}

            {bwProgress.length > 0 && (
              <div style={{ background:"#fff", border:"1.5px solid #e8e8e8", borderRadius:14, padding:16, marginBottom:14 }}>
                <div style={{ fontSize:10, color:"#bbb", letterSpacing:"0.1em", textTransform:"uppercase", marginBottom:10 }}>Bodyweight levels</div>
                {bwProgress.map((v, i) => (
                  <div key={v.key} style={{ display:"flex", justifyContent:"space-between", alignItems:"center", padding:"8px 0", borderBottom:i < bwProgress.length-1 ? "1px solid #f0f0f0" : "none" }}>
                    <div>
                      <div style={{ display:"flex", alignItems:"center", gap:6 }}>
                        {bwLevel(v.level) && <span style={{ fontSize:10, fontWeight:800, color:bwLevel(v.level).color, background:bwLevel(v.level).bg, border:`1px solid ${bwLevel(v.level).border}`, borderRadius:4, padding:"1px 5px" }}>{bwLevel(v.level).name}</span>}
                        {(v.name !== bwLevel(v.level)?.name) && <span style={{ fontSize:13, fontWeight:700, color:"#0a0a0a" }}>{v.name}</span>}
                      </div>
                      <div style={{ fontSize:11, color:"#bbb" }}>{v.sets} set{v.sets===1?"":"s"} · last {fmtDate(v.lastDate) || v.lastDate}</div>
                    </div>
                    <div style={{ textAlign:"right" }}>
                      <div style={{ fontSize:16, fontWeight:900, color:"#1d4ed8" }}>{v.best} reps</div>
                      <div style={{ fontSize:10, color:"#bbb" }}>best · {fmtDate(v.bestDate) || v.bestDate}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {bestSet && (
            <div style={{ background:"#fff", border:"1.5px solid #e8e8e8", borderRadius:14, padding:16, marginBottom:14 }}>
              <div style={{ fontSize:10, color:"#bbb", letterSpacing:"0.1em", textTransform:"uppercase", marginBottom:8 }}>All-time best set</div>
              {pairWithReps ? (
                <div style={{ fontSize:26, fontWeight:900, color:"#0a0a0a", marginBottom:4 }}>
                  {bestSet.bw ? `${bwLabel(bestSet)} · ` : bestSet.weight ? `${bestSet.weight}lbs · ` : ""}{track.label}: {bestSet.value} × {bestSet.reps} reps
                </div>
              ) : (
                <div style={{ fontSize:26, fontWeight:900, color:"#0a0a0a", marginBottom:4 }}>{bestSet.bodyLbs ? loadText(bestSet) : `${bestSet.weight}lbs × ${bestSet.reps}`} reps</div>
              )}
              {isReps
                ? <div style={{ fontSize:11, color:"#bbb" }}>RIR {bestSet.rir}{bestSet.estimated ? " (est.)" : ""} · {ZONE_LABELS[bestSet.zone]} {Math.round(bestSet.score)}{prog.addedLoad && !prog.combinedBodyweight ? " (added weight only)" : ""} · {fmtDate(bestSet.date) || bestSet.date}</div>
                : <div style={{ fontSize:11, color:"#bbb" }}>{!pairWithReps && bestSet.rir != null ? `RIR ${bestSet.rir} · ` : !pairWithReps && bestSet.rpe != null ? `RPE ${bestSet.rpe} · ` : ""}{fmtDate(bestSet.date) || bestSet.date}</div>}
            </div>
            )}

            {showPercentages && !best1RM && bestSet && !prog.addedLoad && (
              <div style={{ background:"#fff", border:"1.5px solid #e8e8e8", borderRadius:14, padding:16, marginBottom:14 }}>
                <div style={{ fontSize:10, color:"#bbb", letterSpacing:"0.1em", textTransform:"uppercase", marginBottom:6 }}>Working weight targets</div>
                <div style={{ fontSize:12, color:"#888", lineHeight:1.5 }}>Needs a set of 8 or fewer reps-plus-RIR to estimate a max. Your sets here are all higher-rep, so they're tracked as Performance instead.</div>
              </div>
            )}

            {showPercentages && best1RM > 0 && (
              <div style={{ background:"#fff", border:"1.5px solid #e8e8e8", borderRadius:14, padding:16, marginBottom:14 }}>
                <div style={{ fontSize:10, color:"#bbb", letterSpacing:"0.1em", textTransform:"uppercase", marginBottom:10 }}>Working weight targets</div>
                <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:8 }}>
                  <div style={{ gridColumn:"1/-1", background:"#0a0a0a", borderRadius:10, padding:"12px 14px", display:"flex", justifyContent:"space-between", alignItems:"center" }}>
                    <span style={{ fontSize:13, color:"#aaa", fontWeight:700 }}>Est. 1RM · 100%</span>
                    <span style={{ fontSize:22, fontWeight:900, color:"#fff" }}>{best1RM}lbs</span>
                  </div>
                  {maxSet && (
                    <div style={{ gridColumn:"1/-1", fontSize:10, color:"#999", marginTop:-2 }}>
                      From your best set of 8 or fewer reps-plus-RIR: {maxSet.weight}lbs × {maxSet.reps} @ RIR {maxSet.rir}{maxSet.estimated ? " (est.)" : ""}, {fmtDate(maxSet.date) || maxSet.date}
                    </div>
                  )}
                  {PCTS.map(pct => (
                    <div key={pct} style={{ background:"#f5f5f5", borderRadius:10, padding:"10px 12px", display:"flex", justifyContent:"space-between", alignItems:"center" }}>
                      <span style={{ fontSize:13, color:"#888", fontWeight:700 }}>{pct}%</span>
                      <span style={{ fontSize:15, fontWeight:800, color:"#0a0a0a" }}>{Math.round(best1RM * pct / 100)}lbs</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {nextSession && (
              <div style={{ background:"#eff6ff", border:"1.5px solid #bfdbfe", borderRadius:14, padding:16, marginBottom:14 }}>
                <div style={{ fontSize:10, color:"#1d4ed8", letterSpacing:"0.1em", textTransform:"uppercase", marginBottom:8 }}>Next session target</div>
                <div style={{ fontSize:24, fontWeight:900, color:"#1d4ed8", marginBottom:4 }}>{nextSession.weight}lbs{nextSession.reps ? ` × ~${nextSession.reps} reps` : ""}</div>
                <div style={{ fontSize:11, color:"#3b82f6" }}>Last session hit the top of your range ({nextSession.fromWeight}lbs × {nextSession.fromReps}) — ready to add weight{nextSession.belowRange && `. Expect to start below ${nextSession.range.min} reps`}</div>
              </div>
            )}

            {isCarries && bestSet && (
              <div style={{ background:"#fff", border:"1.5px solid #e8e8e8", borderRadius:14, padding:16, marginBottom:14 }}>
                <div style={{ fontSize:10, color:"#bbb", letterSpacing:"0.1em", textTransform:"uppercase", marginBottom:8 }}>Carries progression</div>
                <div style={{ fontSize:14, color:"#0a0a0a", fontWeight:600, marginBottom:4 }}>Best: {bestSet.weight}lbs for {bestSet.reps} {ex.trackingType}</div>
                <div style={{ fontSize:11, color:"#bbb" }}>Progress by adding 5–10lbs or an extra length</div>
              </div>
            )}

            {isPlyometric && bestSet && (
              <div style={{ background:"#fff", border:"1.5px solid #e8e8e8", borderRadius:14, padding:16, marginBottom:14 }}>
                <div style={{ fontSize:10, color:"#bbb", letterSpacing:"0.1em", textTransform:"uppercase", marginBottom:8 }}>Volume tracking</div>
                <div style={{ fontSize:14, color:"#0a0a0a", fontWeight:600, marginBottom:4 }}>Best: {bestSet.reps} {ex.trackingType}</div>
                <div style={{ fontSize:11, color:"#bbb" }}>Focus on quality and explosiveness over load</div>
              </div>
            )}

            <div style={{ background:"#fff", border:"1.5px solid #e8e8e8", borderRadius:14, padding:16 }}>
              <div style={{ fontSize:10, color:"#bbb", letterSpacing:"0.1em", textTransform:"uppercase", marginBottom:12 }}>Recent sessions</div>
              {recent.map((s, i) => {
                if (!s?.sets) return null;
                // Reps exercises: top set by the same Epley score as the chart.
                const bodyLbs = prog.combinedBodyweight ? bodyweightAt(bodyweights, parseDate(s.date)) : null;
                const scored = isReps ? (s.sets || []).reduce((b, st) => {
                  const sc = bestScoreOf([st], { trackingType: ex.trackingType, fillRIR: prog.fillRIR, bodyLbs });
                  return sc && (!b || sc.score > b.score) ? { ...sc, st } : b;
                }, null) : null;
                const top = pairWithReps
                  ? s.sets.filter(st => st.perf && st.reps).sort((a,b) => (parseFloat(b.perf)||0) - (parseFloat(a.perf)||0))[0]
                  : (scored?.st
                    || (!isReps && s.sets.filter(st => st.weight && st.perf && !st.bw).sort((a,b) => parseFloat(b.weight)*parseFloat(b.perf) - parseFloat(a.weight)*parseFloat(a.perf))[0])
                    || s.sets.filter(st => st.bw && st.perf).sort((a,b) => (parseFloat(b.perf)||0) - (parseFloat(a.perf)||0))[0]);
                if (!top) return null;
                return (
                  <div key={i} style={{ display:"flex", justifyContent:"space-between", alignItems:"center", padding:"10px 0", borderBottom:i < recent.length-1 ? "1px solid #f0f0f0" : "none" }}>
                    <div>
                      {pairWithReps ? (
                        <div style={{ fontSize:13, fontWeight:700, color:"#0a0a0a" }}>{top.bw ? `${bwLabel(top)} · ` : top.weight ? `${top.weight}lbs · ` : ""}{track.label}: {top.perf} × {top.reps} reps</div>
                      ) : (
                        <div style={{ fontSize:13, fontWeight:700, color:"#0a0a0a" }}>{top.bw ? bwLabel(top) : prog.combinedBodyweight ? `BW + ${top.weight}lbs` : `${top.weight}lbs`} × {top.perf}</div>
                      )}
                      <div style={{ fontSize:11, color:"#bbb" }}>{!pairWithReps && top.rir != null ? `RIR ${top.rir} · ` : !pairWithReps && top.rpe != null ? `RPE ${top.rpe} · ` : ""}{fmtDate(s.date) || s.date}</div>
                    </div>
                    {scored && <span style={{ fontSize:11, color:"#888", fontWeight:700, textAlign:"right" }}>{ZONE_LABELS[scored.zone]}<br/>{Math.round(scored.score)}</span>}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
