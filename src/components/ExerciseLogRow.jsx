import { useState } from "react";
import { TRACK, inp, roundTo, titleCase, slugify, inferMuscleGroup } from "../constants";
import { bestScoreOf, statusText, STATUS_COLORS, MIN_SESSIONS, isFullBodyName, deloadTarget, phaseInfo, DELOAD_DEFAULT_PCT, DELOAD_RIR, DELOAD_RPE } from "../progress";
import StatusDetails from "./StatusDetails";
import { RATINGS, ratingLabel } from "../ratings";
import { parseRepRange, calcSet2Suggestion, calcNextSession, estimateSet, effortToRIR, sumReps, bwLabel, bwOf, bwEasier, bwLevel } from "../utils";
import SetRow from "./SetRow";
import BWPicker from "./BWPicker";
import Tag from "./Tag";
import Toggle from "./Toggle";
import DuplicateExerciseModal from "./DuplicateExerciseModal";
import ExerciseAutocomplete from "./ExerciseAutocomplete";

// prevSets (bodyweight exercises only): start each row at last time's level,
// so most sets need no taps before typing reps.
function makeRows(ex, prevSets) {
  const base = ex.isSuperset
    ? { bw:false, weight:"", perf:"", rir:null, rpe:null, bw2:false, weight2:"", perf2:"" }
    : { bw:false, weight:"", perf:"", rir:null, rpe:null, reps:"" };
  const lastLeveled = (prevSets || []).filter(p => p?.level).slice(-1)[0];
  return Array.from({ length: ex.hasDrop ? ex.sets + 1 : ex.sets }, (_, i) => {
    const p = prevSets?.[i]?.level ? prevSets[i] : lastLeveled;
    return p ? { ...base, level: p.level, variation: p.variation || null } : { ...base };
  });
}

export default function ExerciseLogRow({ ex, entry, prevEntry, subPrevEntry, onChange, readOnly, sessions, onViewAnalysis, effortScale: defaultEffortScale, findExerciseCandidates, onSaveExercise, classifyNewExercise, exerciseNameOptions, isAdHoc, onRemove, subSuggestions, hideEstimates, savedBW, subSavedBW, elRef, onGripStart, isDragging, dayLabel, subStreak, onMakeSubPermanent, progress, phase, unilateral, uniLabel }) {
  const [open, setOpen] = useState(false);
  const [dupCheck, setDupCheck] = useState(null);
  const [classifyingSub, setClassifyingSub] = useState(false);
  const [nudgeDismissed, setNudgeDismissed] = useState(false);
  const [showStatus, setShowStatus] = useState(false);
  // A permanent swap waiting on confirmation: { id, name }. Nothing changes
  // until "Replace" is tapped in the sheet.
  const [confirmSwap, setConfirmSwap] = useState(null);
  const track    = TRACK.find(t => t.key === ex.trackingType) || TRACK[0];
  // Bodyweight exercise (whole body or partial): the weight cell becomes a
  // level chip + weight box — empty weight = bodyweight, a number = added.
  const bwMode = !ex.isSuperset && ex.bodyweightMode !== "none" && (
    ex.bodyweightMode === "full" || ex.bodyweightMode === "partial"
    || ["full", "partial"].includes(progress?.bwType) || isFullBodyName(ex.name));
  const sets     = entry?.sets || makeRows(ex, bwMode ? prevEntry?.sets : null);
  const isSub    = entry?.isSub || false;
  const subName  = entry?.subName || "";
  const subExerciseIdSel = entry?.subExerciseId || null;
  // Substitute picker: your frequent subs as a list with how many times each
  // was subbed, then other same-muscle-group exercises, then free text. Once
  // one of the known options is chosen it collapses to a single row.
  const subOptionsList  = [...(subSuggestions?.recent || []), ...(subSuggestions?.others || [])];
  const hasSubOptions   = subOptionsList.length > 0;
  const subOptionsById  = Object.fromEntries(subOptionsList.map(o => [o.id, o]));
  const matchedSubOption = subExerciseIdSel ? subOptionsById[subExerciseIdSel] : null;
  const timesText = n => n === 1 ? "1 time" : `${n} times`;
  const logged   = ex.isSuperset
    ? sets.some(s => s.weight || s.perf || s.weight2 || s.perf2 || s.bw || s.bw2)
    : sets.some(s => s.bw || s.weight || s.perf);

  // While substituting, "last time" comes from the substitute's own global
  // history, not the original exercise's — never mixed together.
  const effectivePrev = isSub ? subPrevEntry : prevEntry;
  const prevSets = effectivePrev?.sets || [];
  const prevIsSub   = effectivePrev?.isSub || false;
  const prevSubName = effectivePrev?.subName || "";

  const viaSplit = effectivePrev?._viaSplit || null;

  // Last time's rating: this exercise's own, else the workout's.
  const prevRating = effectivePrev?.rating || effectivePrev?.sessionRating || null;

  // Swapped for the same exercise 2+ sessions running → offer to make it
  // permanent. Stays hidden if today is subbed for something else.
  const showSubNudge = !readOnly && !!onMakeSubPermanent && !nudgeDismissed && subStreak?.count >= 2
    && (!isSub || subExerciseIdSel === subStreak.id);
  const subTimesText = subStreak ? `the last ${subStreak.count} sessions${subStreak.total > subStreak.count ? ` (${subStreak.total} times in all)` : ""}` : "";

  // Names you've given bodyweight versions of this exercise before
  // ({a, b} — b is superset exercise B).
  const bwSaved = (isSub ? subSavedBW : savedBW) || { a: [], b: [] };

  // Rep counter — an ephemeral, per-session toggle (resets off like the
  // substitution toggle) that tallies reps across sets as they're logged and,
  // if a target is set, counts down to it. The achieved total gets persisted
  // on save so next session's reference number is real data, not a note.
  const showRepCounter = !ex.isSuperset && track.key === "reps";
  const repCounterOn = !!entry?.repCounter;
  const repGoalStr = entry?.repGoal ?? "";
  const repCounterTotal = sumReps(sets);
  const goalNum = parseFloat(repGoalStr);
  const hasGoal = repGoalStr !== "" && !isNaN(goalNum) && goalNum > 0;
  const remaining = hasGoal ? goalNum - repCounterTotal : null;
  const goalHit = hasGoal && remaining <= 0;
  const counterDisplay = hasGoal
    ? (goalHit ? `✅ ${repCounterTotal} total — goal hit` : `${remaining} to go (${repCounterTotal} of ${goalNum})`)
    : `${repCounterTotal} done`;
  const toggleRepCounter = () => {
    const turningOn = !repCounterOn;
    const prefill = (turningOn && !repGoalStr && effectivePrev?.repCounter && effectivePrev?.repTotal != null)
      ? String(effectivePrev.repTotal) : repGoalStr;
    onChange({ ...entry, sets, repCounter: turningOn, repGoal: prefill });
  };

  const resolveSubName = async (rawName) => {
    if (!rawName?.trim() || !findExerciseCandidates) { onChange({ ...entry, sets, isSub:true, subName:rawName, subExerciseId:null }); return; }
    const { exact, candidates } = findExerciseCandidates(rawName);
    if (exact) {
      onChange({ ...entry, sets, isSub:true, subName:exact.name, subExerciseId:exact.id });
      return;
    }
    if (candidates.length > 0) {
      setDupCheck({ rawName, candidates });
      return;
    }
    // No local match — ask the AI before assuming this is a genuinely new
    // exercise (catches a differently-phrased name for one already logged).
    if (classifyNewExercise) {
      setClassifyingSub(true);
      const { muscleGroup, duplicateEntry } = await classifyNewExercise(rawName);
      setClassifyingSub(false);
      if (duplicateEntry) { setDupCheck({ rawName, candidates: [duplicateEntry] }); return; }
      const id = slugify(rawName), name = titleCase(rawName);
      const resolvedGroup = muscleGroup || inferMuscleGroup(name);
      onChange({ ...entry, sets, isSub:true, subName:name, subExerciseId:id });
      if (onSaveExercise) onSaveExercise({ id, name, trackingType: ex.trackingType, exType: ex.exType, muscleGroup: resolvedGroup, createdAt: Date.now() });
      return;
    }
    const id = slugify(rawName), name = titleCase(rawName);
    onChange({ ...entry, sets, isSub:true, subName:name, subExerciseId:id });
    if (onSaveExercise) onSaveExercise({ id, name, trackingType: ex.trackingType, exType: ex.exType, muscleGroup: inferMuscleGroup(name), createdAt: Date.now() });
  };

  // Picking a suggested exercise straight from the dropdown — already a known
  // catalog entry, so no name resolution/dup-check needed.
  const selectSub = (id, name) => onChange({ ...entry, sets, isSub:true, subName:name, subExerciseId:id });

  const pairWithReps = !ex.isSuperset && !!track.pairWithReps;

  // Effort scale is per-exercise (a bodybuilding bench press might use RIR while
  // a powerlifting squat uses RPE) — falls back to the app-wide default for
  // exercises that predate this or never had it explicitly set.
  const effortScale = ex.effortScale || defaultEffortScale || "rir";
  const showEffort = !ex.isSuperset && (effortScale === "rir" || effortScale === "rpe");

  // PR: today's best set vs the best set of the last session you actually
  // did this exercise, both on the same RIR-adjusted Epley score as the
  // progress chart (unrated sets use this exercise's own median RIR).
  const hasPR = !ex.isSuperset && !isSub && track.key === "reps" && (() => {
    const series = progress?.weightedSeries || [];
    const prev = series.length ? series[series.length - 1].score : null;
    const today = bestScoreOf(sets, { trackingType: ex.trackingType, fillRIR: progress?.fillRIR ?? 1, bodyLbs: progress?.combinedBodyweight ? progress.currentBodyLbs : null });
    return !!today && prev > 0 && today.score > prev;
  })();
  // Card status: last completed session vs the median of the 3 before it.
  const cardStatus = !isSub ? progress?.status : null;

  const repRange = parseRepRange(ex.target);
  const toppedRange = !ex.isSuperset && !isSub && track.key === "reps" && repRange && sets.some(s => !s.bw && s.perf && parseFloat(s.perf) >= repRange.max);
  // What today's sets earn for next time, and what last time's earned for today.
  // Hidden while editing a past session: "last time" would be that same session.
  const nextTarget = toppedRange ? calcNextSession(sets, ex) : null;
  const showEstimates = !readOnly && !hideEstimates && track.key === "reps" && !prevIsSub;
  // Deload week: this exercise's deload numbers replace the usual target.
  const isDeload = phase?.phase === "deload";
  const deload = isDeload && !ex.isSuperset && !readOnly ? deloadTarget(progress, phase.pct || DELOAD_DEFAULT_PCT) : null;
  const todayTarget = showEstimates && !isDeload ? calcNextSession(prevSets, ex) : null;
  // %/week over the running phase (or the last 6 weeks).
  const rateText = progress?.rate
    ? `${progress.rate.pctPerWeek >= 0 ? "+" : ""}${(progress.rate.pctPerWeek * 100).toFixed(1)}%/wk${progress.rate.during ? ` while ${phaseInfo(progress.rate.during)?.verb.toLowerCase()}` : " lately"}`
    : null;
  const repsText = t => t.reps ? ` × ~${t.reps} reps` : "";

  const enrichedSets = sets.map((s, i) => {
    if (!prevSets[i]) return { ...s, _prev:"—", _prevA:"—", _prevB:"—", _prevIsSub:false, _prevRir:null };
    if (ex.isSuperset) {
      const pA = `${bwLabel(prevSets[i]) || prevSets[i].weight || "—"}×${prevSets[i].perf||"—"}`;
      const pB = `${bwLabel(prevSets[i], "2") || prevSets[i].weight2 || "—"}×${prevSets[i].perf2||"—"}`;
      return { ...s, _prev:pA, _prevA:pA, _prevB:pB, _prevIsSub:false, _prevRir:null };
    }
    const pv = prevSets[i];
    // "Hard +20" for a level-chip set with added weight.
    const weightPart = bwLabel(pv) || (pv.level && pv.weight ? `${pv.variation || bwLevel(pv.level)?.short || ""} +${pv.weight}` : (pv.weight || "—"));
    const raw = pairWithReps
      ? `${weightPart}·${prevSets[i].perf||"—"}×${prevSets[i].reps||"—"}`
      : `${weightPart}×${prevSets[i].perf||"—"}`;
    const prevRir = prevSets[i].rir != null && prevSets[i].rir !== "" ? prevSets[i].rir : null;
    const prevRpe = prevSets[i].rpe != null && prevSets[i].rpe !== "" ? prevSets[i].rpe : null;
    return { ...s, _prev:raw, _prevIsSub:prevIsSub, _prevRir:prevRir, _prevRpe:prevRpe };
  });

  const showAnalysisBtn = ((!ex.exType || ex.exType === "compound") || ex.exType === "isolation" || ex.exType === "carries" || ex.exType === "plyometric") && track.key === "reps";

  const updSet = (i, f, v) => {
    const n = sets.map((s,idx) => {
      if (idx !== i) return s;
      const next = {...s,[f]:v};
      // Level-chip rows: bodyweight when reps are in and no weight is typed.
      if (bwMode && (f === "weight" || f === "perf")) next.bw = !(parseFloat(next.weight) > 0) && String(next.perf || "").trim() !== "";
      return next;
    });
    onChange({...entry, sets:n});
  };
  const isDropRow = i => (ex.hasDrop && i === ex.sets) || !!sets[i]?.isDropSet;
  // Turning BW on picks up the level and name from the set above (one level
  // easier if this row is a drop set), else from the same set last time, so
  // it only needs changing when you switch versions. side "2" = superset B.
  const toggleBW = (i, side = "") => {
    const cur = bwOf(sets[i], side);
    let level = null, variation = null;
    if (!cur.bw) {
      const above = i > 0 ? bwOf(sets[i-1], side) : null;
      const last  = bwOf(prevSets[i], side);
      if (above?.bw && above.level) {
        level = isDropRow(i) ? bwEasier(above.level) : above.level;
        variation = isDropRow(i) && level !== above.level ? null : above.variation;
      } else if (last.bw) { level = last.level; variation = last.variation; }
    }
    const n = sets.map((x, idx) => idx !== i ? x : { ...x, ["bw"+side]: !cur.bw, ["level"+side]: level, ["variation"+side]: variation });
    onChange({...entry, sets:n});
  };
  const pickBW = (i, level, variation, side = "") => {
    const n = sets.map((x, idx) => idx !== i ? x : { ...x, ["level"+side]: level, ["variation"+side]: variation });
    onChange({...entry, sets:n});
  };
  const addSet = () => {
    const last = sets[sets.length - 1];
    const newRow = ex.isSuperset
      ? {bw:!!last?.bw, level:last?.bw ? last.level || null : null, variation:last?.bw ? last.variation || null : null, weight:"", perf:"", rir:null,
         bw2:!!last?.bw2, level2:last?.bw2 ? last.level2 || null : null, variation2:last?.bw2 ? last.variation2 || null : null, weight2:"", perf2:""}
      : bwMode
      ? {bw:false, level:last?.level || null, variation:last?.variation || null, weight:last?.weight || "", perf:"", rir:null, reps:""}
      : {bw:!!last?.bw, level:last?.bw ? last.level || null : null, variation:last?.bw ? last.variation || null : null, weight:"", perf:"", rir:null, reps:""};
    onChange({...entry, sets:[...sets, newRow]});
  };
  // How much a drop set drops the weight: changed on the spot in this card,
  // else the program's setting for the exercise, else 50%.
  const dropPct = (() => {
    const v = parseFloat(entry?.dropPct ?? ex.dropPct);
    return v > 0 && v < 100 ? v : 50;
  })();
  const dropWeight = w => (w > 0 ? roundTo(w * (1 - dropPct / 100), 2.5) : null);
  // Tacks on an extra set flagged as a drop set, decided in the moment rather
  // than planned on the exercise ahead of time (that's ex.hasDrop). Prefills
  // the last set's weight minus the drop %.
  const addDropSet = () => {
    const last = sets[sets.length - 1];
    const lastWeight = last && !last.bw ? parseFloat(last.weight) : NaN;
    const prefillWeight = !isNaN(lastWeight) && lastWeight > 0 ? String(dropWeight(lastWeight)) : "";
    // Bodyweight: there's no weight to drop, so drop a level instead (feet
    // off the box, bar higher…). Each further drop goes one level easier.
    // Level-chip rows drop a level and shed any added weight.
    const newRow = bwMode
      ? {bw:false, level:bwEasier(last?.level) || last?.level || null, variation:null, weight:"", perf:"", rir:null, reps:"", isDropSet:true}
      : last?.bw
      ? {bw:true, level:bwEasier(last.level), variation:null, weight:"", perf:"", rir:null, reps:"", isDropSet:true}
      : {bw:false, weight:prefillWeight, perf:"", rir:null, reps:"", isDropSet:true};
    onChange({...entry, sets:[...sets, newRow]});
  };
  const delSet = i => onChange({...entry, sets:sets.filter((_,idx) => idx!==i)});

  const getSuggestion = i => {
    if (bwMode) return null; // weight-jump suggestions don't fit bodyweight + vest
    if (track.key !== "reps") return null;
    const isDrop = (ex.hasDrop && i === ex.sets) || !!sets[i]?.isDropSet;
    if (isDrop || i >= ex.sets - 1) return null;
    const s = sets[i];
    if (!s || !s.weight || !s.perf || s.bw) return null;
    return calcSet2Suggestion(s.weight, s.perf, effortToRIR(s), ex.target);
  };

  const isReps = track.key === "reps";
  const gridCols = [
    "20px", "1fr", "1fr",
    pairWithReps ? "1fr" : null,
    showEffort ? "52px" : null,
    "56px",
  ].filter(Boolean).join(" ");
  const headers  = ["#", bwMode ? "LEVEL · LBS" : "WEIGHT", track.label.toUpperCase(), pairWithReps && "REPS", showEffort && effortScale.toUpperCase(), "LAST"].filter(Boolean);

  return (
    <div ref={elRef} style={{ background:isDragging?"#eff6ff":"#fff", border:`1.5px solid ${isDragging?"#2563eb":open?"#33333333":"#e8e8e8"}`, borderRadius:12, marginBottom:8, overflow:"hidden", opacity:isDragging?0.9:1 }}>
      <div onClick={() => setOpen(o=>!o)} style={{ display:"flex", alignItems:"center", gap:10, padding:onGripStart?"13px 14px 13px 6px":"13px 14px", cursor:"pointer" }}>
        {onGripStart && (
          <div onMouseDown={e => { e.preventDefault(); onGripStart(ex.id); }} onTouchStart={() => onGripStart(ex.id)} onClick={e => e.stopPropagation()}
            style={{ cursor:"grab", color:"#ccc", fontSize:18, padding:"2px 2px", margin:"-2px -4px -2px 0", flexShrink:0, userSelect:"none", WebkitUserSelect:"none", touchAction:"none" }}>⠿</div>
        )}
        <div style={{ width:7, height:7, borderRadius:"50%", background:logged?"#16a34a":"#e8e8e8", flexShrink:0 }} />
        <div style={{ flex:1 }}>
          <div style={{ display:"flex", alignItems:"center", gap:6, flexWrap:"wrap" }}>
            <span style={{ fontSize:14, fontWeight:700, color:"#0a0a0a" }}>{ex.name}</span>
            {hasPR && <Tag color="#16a34a" bg="#dcfce7">PR</Tag>}
            {cardStatus && (
              // Tapping the badge opens the card with the numbers behind it.
              <span onClick={e => { e.stopPropagation(); setOpen(true); setShowStatus(true); }} style={{ cursor:"pointer" }}>
                <Tag color={STATUS_COLORS[cardStatus.dir].color} bg={STATUS_COLORS[cardStatus.dir].bg}>{statusText(cardStatus)}</Tag>
              </span>
            )}
            {isSub && <Tag color="#ea580c" bg="#fff7ed">Sub</Tag>}
            {unilateral && !isSub && <Tag color="#0e7490" bg="#ecfeff">{uniLabel}</Tag>}
            {!isSub && prevIsSub && <Tag color="#f59e0b" bg="#fffbeb">Last: sub</Tag>}
            {toppedRange && <Tag color="#2563eb" bg="#eff6ff">↑ Add weight</Tag>}
          </div>
          <div style={{ fontSize:11, color:"#bbb", marginTop:2 }}>
            {ex.isSuperset ? `${ex.sets} sets · Superset` : `${ex.sets} sets${ex.hasDrop?" + drop":""} · ${ex.target} ${track.label.toLowerCase()}`}
            {isAdHoc && <span style={{ marginLeft:6, color:"#f59e0b", fontWeight:700 }}>· Added today</span>}
          </div>
          {isAdHoc && onRemove && !readOnly && (
            <button onClick={e => { e.stopPropagation(); onRemove(); }} style={{ display:"block", fontSize:10, color:"#dc2626", background:"none", border:"none", padding:0, marginTop:4, fontWeight:700, cursor:"pointer" }}>✕ Remove</button>
          )}
          {showSubNudge && !open && (
            <div style={{ fontSize:10, color:"#7c3aed", marginTop:3, fontWeight:700 }}>↻ You've done {subStreak.name} instead {subTimesText} — make it permanent?</div>
          )}
          {!showSubNudge && prevIsSub && prevSubName && !open && (
            <div style={{ fontSize:10, color:"#f59e0b", marginTop:3, fontWeight:600 }}>↻ Last session: {prevSubName}</div>
          )}
          {!prevIsSub && viaSplit && !open && (
            <div style={{ fontSize:10, color:"#888", marginTop:3, fontWeight:600 }}>↻ Last logged via "{viaSplit}"</div>
          )}
          {!repCounterOn && effectivePrev?.repCounter && effectivePrev?.repTotal != null && !open && (
            <div style={{ fontSize:10, color:"#2563eb", marginTop:3, fontWeight:600 }}>🔢 Last: {effectivePrev.repTotal} total reps</div>
          )}
          {todayTarget && !toppedRange && !open && (
            <div style={{ fontSize:10, color:"#2563eb", marginTop:3, fontWeight:600 }}>↑ Target: {todayTarget.weight}lbs{repsText(todayTarget)}</div>
          )}
          {toppedRange && !open && (
            <div style={{ fontSize:10, color:"#2563eb", marginTop:3, fontWeight:600 }}>
              Hit {repRange.max} reps — go heavier next session{nextTarget ? ` (${nextTarget.weight}lbs${repsText(nextTarget)})` : ""}
            </div>
          )}
        </div>
        <span style={{ color:"#bbb", fontSize:18 }}>{open ? "−" : "+"}</span>
      </div>

      {open && (
        <div style={{ padding:"0 14px 14px", borderTop:"1px solid #e8e8e8" }}>
          {ex.notes && <div style={{ fontSize:11, color:"#bbb", margin:"10px 0 10px", fontStyle:"italic" }}>{ex.notes}</div>}

          {/* What progress tracks here, in plain words; tap for the numbers. */}
          {!isSub && progress && !progress.unscored && (progress.weightedSeries.length > 0 || progress.bodyweightSeries.length > 0) && (
            <div style={{ margin:"10px 0" }}>
              <button onClick={() => cardStatus && setShowStatus(v => !v)} style={{ display:"flex", alignItems:"center", gap:8, width:"100%", background:"none", border:"none", padding:0, cursor:cardStatus ? "pointer" : "default", fontFamily:"inherit", textAlign:"left" }}>
                {cardStatus && <Tag color={STATUS_COLORS[cardStatus.dir].color} bg={STATUS_COLORS[cardStatus.dir].bg}>{statusText(cardStatus)}</Tag>}
                <span style={{ fontSize:11, color:"#999", lineHeight:1.4 }}>
                  {cardStatus
                    ? <>Best set each session, as one comparable score{rateText ? ` · ${rateText}` : ""}{progress.days ? ` · done on ${progress.days.join(" & ")}` : ""} · <span style={{ color:"#2563eb", fontWeight:700 }}>{showStatus ? "hide numbers" : "show numbers"}</span></>
                    : progress.addedLoad && !progress.combinedBodyweight && progress.sessions[progress.sessions.length - 1]?.top
                      ? "Progress: weighted sets here count only the added weight. Add your body weight in Settings to get a status."
                      : `Progress: best set each session, as one comparable score. Status after ${MIN_SESSIONS + 1} sessions.`}
                </span>
              </button>
              {cardStatus && showStatus && <div style={{ marginTop:8 }}><StatusDetails status={cardStatus} /></div>}
            </div>
          )}

          {deload && (
            <div style={{ background:"#f5f3ff", border:"1px solid #ddd6fe", borderRadius:8, padding:"8px 12px", margin:"10px 0" }}>
              <div style={{ fontSize:13, fontWeight:800, color:"#5b21b6" }}>
                Deload {phase.pct || DELOAD_DEFAULT_PCT}%: {deload.bodyweight ? `bodyweight × ${deload.reps}` : `${deload.added ? "BW + " : ""}${deload.weight}lbs × ${deload.reps}`}
              </div>
              <div style={{ fontSize:11, color:"#7c3aed", marginTop:2 }}>
                Aim for {(ex.effortScale || "rir") === "rpe" ? `RPE ${DELOAD_RPE}` : `RIR ${DELOAD_RIR}`} — easy, crisp reps. From your last normal session ({deload.from}){deload.bodyweight && !deload.added ? ", same level, about a third fewer reps" : ""}.
              </div>
            </div>
          )}

          {todayTarget && (
            <div style={{ background:"#eff6ff", border:"1px solid #bfdbfe", borderRadius:8, padding:"8px 12px", margin:"10px 0" }}>
              <div style={{ fontSize:13, fontWeight:800, color:"#1d4ed8" }}>↑ Target: {todayTarget.weight}lbs{repsText(todayTarget)}</div>
              <div style={{ fontSize:11, color:"#3b82f6", marginTop:2 }}>
                Last time you hit {todayTarget.fromWeight}×{todayTarget.fromReps}, the top of your range
                {todayTarget.belowRange && ` — expect to start below ${todayTarget.range.min} reps`}
              </div>
            </div>
          )}

          {prevIsSub && (
            <div style={{ background:"#fffbeb", border:"1px solid #fde68a", borderRadius:8, padding:"8px 12px", marginBottom:10 }}>
              <div style={{ fontSize:11, fontWeight:800, color:"#92400e", marginBottom:2 }}>↻ Last session was a substitution</div>
              {prevSubName
                ? <div style={{ fontSize:11, color:"#92400e" }}>You did <strong>{prevSubName}</strong> instead — numbers below are from that exercise, not {ex.name}</div>
                : <div style={{ fontSize:11, color:"#92400e" }}>Numbers below are from a different exercise, not {ex.name}</div>
              }
            </div>
          )}

          {!prevIsSub && viaSplit && (
            <div style={{ background:"#f9fafb", border:"1px solid #eeeeee", borderRadius:8, padding:"8px 12px", marginBottom:10 }}>
              <div style={{ fontSize:11, color:"#888" }}>↻ Last logged via <strong>"{viaSplit}"</strong> — numbers below are from that workout, not this one</div>
            </div>
          )}

          {showSubNudge && (
            <div style={{ background:"#f5f3ff", border:"1px solid #ddd6fe", borderRadius:8, padding:"10px 12px", marginBottom:12 }}>
              <div style={{ display:"flex", justifyContent:"space-between", gap:8 }}>
                <div style={{ fontSize:12, fontWeight:800, color:"#5b21b6", lineHeight:1.4 }}>
                  You've done {subStreak.name} instead of {ex.name} {subTimesText}
                </div>
                <button onClick={() => setNudgeDismissed(true)} aria-label="Not now" style={{ background:"none", border:"none", color:"#a78bfa", fontSize:14, cursor:"pointer", padding:0, flexShrink:0, alignSelf:"flex-start" }}>✕</button>
              </div>
              <div style={{ fontSize:11, color:"#7c3aed", margin:"3px 0 8px" }}>Make it permanent? {subStreak.name} would take this spot in {dayLabel}, same sets and rep target.</div>
              <div style={{ display:"flex", gap:8 }}>
                <button onClick={() => setConfirmSwap({ id: subStreak.id, name: subStreak.name })} style={{ flex:1, padding:8, background:"#7c3aed", color:"#fff", border:"none", borderRadius:8, fontSize:12, fontWeight:800, fontFamily:"inherit", cursor:"pointer" }}>Make it permanent…</button>
                {!isSub && (
                  <button onClick={() => selectSub(subStreak.id, subStreak.name)} style={{ flex:1, padding:8, background:"#fff", color:"#7c3aed", border:"1.5px solid #ddd6fe", borderRadius:8, fontSize:12, fontWeight:800, fontFamily:"inherit", cursor:"pointer" }}>Just sub it today</button>
                )}
              </div>
            </div>
          )}

          {!readOnly && !ex.isSuperset && !isSub && (
            // One-sided today? Logs to its own history (e.g. "Leg Extensions (Single Leg)").
            <div style={{ marginBottom:10 }}>
              <Toggle on={!!unilateral} color="#0e7490" label={`${uniLabel} — its own history`}
                onToggle={() => onChange({ ...entry, sets, unilateral: !unilateral })} />
            </div>
          )}

          {!readOnly && (
            <div style={{ marginBottom:12 }}>
              <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", gap:8 }}>
                <Toggle on={isSub} onToggle={() => onChange({...entry, sets, isSub:!isSub, subName:"", subExerciseId:null})} label="Mark as substitution" />
                {onMakeSubPermanent && isSub && subExerciseIdSel && subName && !classifyingSub && subExerciseIdSel !== ex.exerciseId && (
                  <button onClick={() => setConfirmSwap({ id: subExerciseIdSel, name: subName })} style={{ padding:"4px 9px", background:"#f5f3ff", border:"1px solid #ddd6fe", borderRadius:999, color:"#6d28d9", fontSize:11, fontWeight:700, fontFamily:"inherit", cursor:"pointer", whiteSpace:"nowrap", flexShrink:0 }}>
                    Make permanent…
                  </button>
                )}
              </div>
              {isSub && (
                <div style={{ marginTop:8 }}>
                  {matchedSubOption ? (
                    // Chosen: one compact row, with how often it's been the sub.
                    <div style={{ display:"flex", alignItems:"center", gap:8, background:"#fff7ed", border:"1px solid #fed7aa", borderRadius:8, padding:"8px 10px" }}>
                      <div style={{ flex:1, minWidth:0 }}>
                        <div style={{ fontSize:13, fontWeight:800, color:"#c2410c" }}>↻ {matchedSubOption.name}</div>
                        {matchedSubOption.count > 0 && (
                          <div style={{ fontSize:10, color:"#ea580c", marginTop:1 }}>Subbed for {ex.name} {timesText(matchedSubOption.count)} before</div>
                        )}
                      </div>
                      <button onClick={() => onChange({ ...entry, sets, isSub:true, subName:"", subExerciseId:null })} style={{ background:"none", border:"none", color:"#ea580c", fontSize:11, fontWeight:800, cursor:"pointer", fontFamily:"inherit", flexShrink:0 }}>Change</button>
                    </div>
                  ) : (
                    <>
                      {!subName && subSuggestions?.recent?.length > 0 && (
                        <div style={{ border:"1px solid #e8e8e8", borderRadius:8, overflow:"hidden", marginBottom:8 }}>
                          <div style={{ display:"flex", justifyContent:"space-between", padding:"6px 10px", background:"#f9fafb", borderBottom:"1px solid #eeeeee", fontSize:9, fontWeight:800, color:"#999", letterSpacing:"0.08em" }}>
                            <span>YOUR FREQUENT SUBS</span><span>TIMES SUBBED</span>
                          </div>
                          {subSuggestions.recent.map((r, idx) => {
                            const max = subSuggestions.recent[0].count || 1;
                            return (
                              <button key={r.id} onClick={() => selectSub(r.id, r.name)} style={{ display:"grid", gridTemplateColumns:"1fr 60px 52px", alignItems:"center", gap:8, width:"100%", padding:"9px 10px", background:"#fff", border:"none", borderTop:idx?"1px solid #f3f3f3":"none", cursor:"pointer", fontFamily:"inherit", textAlign:"left" }}>
                                <span style={{ fontSize:13, fontWeight:700, color:"#0a0a0a", overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{r.name}</span>
                                <span style={{ height:6, background:"#f3f4f6", borderRadius:3, overflow:"hidden" }}>
                                  <span style={{ display:"block", height:"100%", width:`${Math.max(12, Math.round(r.count / max * 100))}%`, background:"#fb923c", borderRadius:3 }} />
                                </span>
                                <span style={{ fontSize:11, fontWeight:800, color:"#ea580c", textAlign:"right" }}>{timesText(r.count)}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                      {subSuggestions?.others?.length > 0 && (
                        <select value={subName ? "__new__" : ""}
                          onChange={e => e.target.value === "__new__"
                            ? onChange({ ...entry, sets, isSub:true, subName:"", subExerciseId:null })
                            : selectSub(e.target.value, subOptionsById[e.target.value]?.name)}
                          style={{ ...inp, cursor:"pointer", marginBottom:8, color:"#555" }}>
                          <option value="" disabled>{subSuggestions.recent?.length ? "Or pick another" : "Pick"} {subSuggestions.group ? `${subSuggestions.group.toLowerCase()} ` : ""}exercise…</option>
                          {subSuggestions.others.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
                        </select>
                      )}
                      <ExerciseAutocomplete
                        value={subName}
                        onChange={v => onChange({...entry, sets, isSub:true, subName:v})}
                        onSelect={v => { onChange({...entry, sets, isSub:true, subName:v}); resolveSubName(v); }}
                        onBlur={v => resolveSubName(v)}
                        options={exerciseNameOptions}
                        placeholder={hasSubOptions ? "…or type one, e.g. DB Shoulder Press" : "What did you do instead? e.g. DB Shoulder Press"}
                        disabled={classifyingSub}
                        style={{ fontSize:12 }}
                      />
                      {classifyingSub && <div style={{ fontSize:10, color:"#2563eb", marginTop:4, fontWeight:600 }}>Checking for a match...</div>}
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          {!readOnly && showRepCounter && (
            <div style={{ marginBottom:12 }}>
              <Toggle on={repCounterOn} onToggle={toggleRepCounter} label="Rep counter" color="#2563eb" />
              {repCounterOn ? (
                <div style={{ display:"flex", alignItems:"center", gap:8, marginTop:8 }}>
                  <input type="number" inputMode="numeric" value={repGoalStr} onChange={e=>onChange({...entry, sets, repCounter:true, repGoal:e.target.value})} placeholder="Target (optional)" style={{ ...inp, flex:1 }} />
                  <div style={{ fontSize:12, fontWeight:800, color:goalHit?"#16a34a":"#2563eb", whiteSpace:"nowrap" }}>{counterDisplay}</div>
                </div>
              ) : effectivePrev?.repCounter && effectivePrev?.repTotal != null && (
                <div style={{ fontSize:11, color:"#888", marginTop:6 }}>Last time: {effectivePrev.repTotal} total reps</div>
              )}
            </div>
          )}
          {readOnly && isSub && subName && (
            <div style={{ background:"#fff7ed", border:"1px solid #fed7aa", borderRadius:7, padding:"6px 10px", fontSize:12, color:"#ea580c", marginBottom:10 }}>
              Sub: {subName}
            </div>
          )}

          {ex.isSuperset ? (
            <>
              <div style={{ fontSize:11, color:"#888", marginBottom:12, lineHeight:1.7 }}>
                <span style={{ fontWeight:800, color:"#0a0a0a" }}>A</span> {ex.supersetNameA}&nbsp;&nbsp;·&nbsp;&nbsp;<span style={{ fontWeight:800, color:"#0a0a0a" }}>B</span> {ex.supersetNameB}
              </div>
              <div style={{ display:"grid", gridTemplateColumns:"26px 1fr 1fr 56px", gap:"0 6px", marginBottom:4 }}>
                {["", "WEIGHT", "REPS", "LAST"].map(h => <div key={h} style={{ fontSize:10, color:"#bbb", fontWeight:700 }}>{h}</div>)}
              </div>
              {enrichedSets.map((s, i) => (
                <div key={i} style={{ marginBottom:10 }}>
                  <div style={{ display:"grid", gridTemplateColumns:"26px 1fr 1fr 56px", gap:"0 6px", alignItems:"center", marginBottom:4 }}>
                    <div style={{ fontSize:11, fontWeight:800, color:"#0a0a0a" }}>{i+1}A</div>
                    <BWPicker {...bwOf(s)} weight={s.weight} readOnly={readOnly} bg="#f8f8f8" border="1px solid #e8e8e8" saved={bwSaved.a}
                      onToggleBW={() => toggleBW(i)} onWeight={v => updSet(i,"weight",v)} onPick={(lvl, v) => pickBW(i, lvl, v)} />
                    <input disabled={readOnly} value={s.perf||""} onChange={e=>updSet(i,"perf",e.target.value)} placeholder="reps" style={{ ...inp, padding:"5px 7px", fontSize:12, background:"#f8f8f8", border:"1px solid #e8e8e8" }} />
                    <div style={{ fontSize:11, textAlign:"right", color:"#bbb", paddingLeft:2 }}>{s._prevA||"—"}</div>
                  </div>
                  <div style={{ display:"grid", gridTemplateColumns:"26px 1fr 1fr 56px", gap:"0 6px", alignItems:"center" }}>
                    <div style={{ fontSize:11, fontWeight:800, color:"#555" }}>{i+1}B</div>
                    <BWPicker {...bwOf(s, "2")} weight={s.weight2} readOnly={readOnly} bg="#f8f8f8" border="1px solid #e8e8e8" saved={bwSaved.b}
                      onToggleBW={() => toggleBW(i, "2")} onWeight={v => updSet(i,"weight2",v)} onPick={(lvl, v) => pickBW(i, lvl, v, "2")} />
                    <input disabled={readOnly} value={s.perf2||""} onChange={e=>updSet(i,"perf2",e.target.value)} placeholder="reps" style={{ ...inp, padding:"5px 7px", fontSize:12, background:"#f8f8f8", border:"1px solid #e8e8e8" }} />
                    <div style={{ fontSize:11, textAlign:"right", color:"#bbb", paddingLeft:2 }}>{s._prevB||"—"}</div>
                  </div>
                  {!readOnly && sets.length > 1 && (
                    <button onClick={() => delSet(i)} style={{ background:"none", border:"none", color:"#d0d0d0", fontSize:10, cursor:"pointer", padding:"3px 0 0", fontFamily:"inherit" }}>Remove set</button>
                  )}
                </div>
              ))}
            </>
          ) : (
            <>
              <div style={{ display:"grid", gridTemplateColumns:gridCols, gap:"0 6px", marginBottom:6 }}>
                {headers.map(h => (
                  <div key={h} style={{ fontSize:10, color:"#bbb", fontWeight:700, marginBottom:4 }}>{h}</div>
                ))}
              </div>
              {enrichedSets.map((s, i) => {
                const isDrop   = (ex.hasDrop && i === ex.sets) || !!s.isDropSet;
                const suggestion = !isDrop ? getSuggestion(i) : null;
                return (
                  <SetRow key={i} s={s} i={i} isDrop={isDrop} track={track} readOnly={readOnly}
                    weightHint={isDrop && !bwMode && i > 0 && !sets[i-1]?.bw ? dropWeight(parseFloat(sets[i-1]?.weight)) : null}
                    effortScale={showEffort ? effortScale : "none"}
                    suggestion={suggestion}
                    estimate={showEstimates && !suggestion && !bwMode ? estimateSet(sets, prevSets, i, ex) : null}
                    bwMode={bwMode}
                    onUpdate={(f,v) => updSet(i,f,v)}
                    onToggleBW={() => toggleBW(i)}
                    onPickBW={(lvl, v) => pickBW(i, lvl, v)}
                    savedNames={bwSaved.a}
                    onDelete={() => delSet(i)}
                  />
                );
              })}
            </>
          )}

          {(ex.hasDrop || sets.some(s => s.isDropSet)) && (
            <div style={{ background:"#fffbeb", border:"1px solid #fde68a", borderRadius:7, padding:"6px 10px", fontSize:11, color:"#92400e", marginBottom:8 }}>
              ↓ Drop set = {sets.some(s => s.isDropSet && s.bw) ? "drop a level (easier version), go to failure" : `drop the weight ${dropPct}%, go to failure`}
            </div>
          )}

          {!readOnly && (
            <div style={{ display:"flex", gap:8, marginBottom:8 }}>
              <button onClick={addSet} style={{ flex:1, padding:8, background:"transparent", border:"1.5px dashed #e8e8e8", borderRadius:8, color:"#bbb", fontSize:12, fontFamily:"inherit", fontWeight:600, cursor:"pointer" }}>
                + Add set
              </button>
              {!ex.isSuperset && (
                <div style={{ flex:1, display:"flex", border:"1.5px dashed #fde68a", borderRadius:8, overflow:"hidden" }}>
                  <button onClick={addDropSet} style={{ flex:1, padding:8, background:"transparent", border:"none", color:"#b45309", fontSize:12, fontFamily:"inherit", fontWeight:600, cursor:"pointer" }}>
                    ↓ Add drop set
                  </button>
                  {/* How much this drop takes off — defaults to the program's setting. */}
                  <label style={{ display:"flex", alignItems:"center", gap:2, padding:"0 8px", borderLeft:"1px dashed #fde68a", color:"#b45309", fontSize:11, fontWeight:700 }}>
                    −
                    <input type="number" inputMode="numeric" value={entry?.dropPct ?? ex.dropPct ?? 50}
                      onChange={e => onChange({ ...entry, sets, dropPct: e.target.value })}
                      style={{ width:30, border:"none", background:"transparent", color:"#b45309", fontSize:12, fontWeight:800, fontFamily:"inherit", textAlign:"right", padding:0, outline:"none" }} />
                    %
                  </label>
                </div>
              )}
            </div>
          )}

          {/* Below the sets: it appears mid-typing and must not push the field down */}
          {toppedRange && (
            <div style={{ background:"#eff6ff", border:"1px solid #bfdbfe", borderRadius:8, padding:"10px 12px", marginBottom:10 }}>
              <div style={{ fontSize:11, fontWeight:800, color:"#1d4ed8", marginBottom:3 }}>↑ You hit the top of your rep range ({repRange.max} reps)</div>
              <div style={{ fontSize:11, color:"#3b82f6", marginBottom:nextTarget?4:0 }}>Increase the weight next session — you've earned it.</div>
              {nextTarget && (
                <div style={{ fontSize:11, color:"#1d4ed8", fontWeight:700 }}>
                  Next session: {nextTarget.weight}lbs{repsText(nextTarget)} (+{Math.round((nextTarget.weight / nextTarget.fromWeight - 1) * 100)}%) · Round to your nearest available increment
                  {nextTarget.belowRange && ` · Expect to start below ${nextTarget.range.min} reps`}
                </div>
              )}
            </div>
          )}

          {showAnalysisBtn && (
            <button onClick={onViewAnalysis} style={{ width:"100%", padding:10, background:"#f0fdf4", border:"1px solid #bbf7d0", borderRadius:8, color:"#15803d", fontSize:12, fontFamily:"inherit", fontWeight:700, cursor:"pointer", marginBottom:8 }}>
              📊 Performance Analysis & Targets →
            </button>
          )}

          {(effectivePrev?.note || prevRating) && (
            <div style={{ background:"#f9fafb", border:"1px solid #eeeeee", borderRadius:8, padding:"9px 11px", marginBottom:8 }}>
              <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:effectivePrev?.note ? 4 : 0 }}>
                <div style={{ fontSize:10, fontWeight:700, color:"#aaa", letterSpacing:"0.07em" }}>LAST SESSION{effectivePrev?.note ? " NOTE" : ""}</div>
                {prevRating && <div style={{ fontSize:11, fontWeight:800, color:"#555" }}>{prevRating}/5 · {ratingLabel(prevRating)}{effectivePrev?.rating ? "" : " (workout)"}</div>}
              </div>
              {effectivePrev?.note && <div style={{ fontSize:12, color:"#555", lineHeight:1.55, fontStyle:"italic" }}>{effectivePrev.note}</div>}
            </div>
          )}
          {!readOnly && (
            <>
              <textarea value={entry?.note||""} onChange={e=>onChange({...entry, sets, note:e.target.value})} placeholder="Session note..." rows={2} style={{ ...inp, resize:"none", fontFamily:"inherit", fontSize:12 }} />
              {/* Optional: how this one exercise went, separate from the workout. */}
              <div style={{ display:"flex", alignItems:"center", gap:6, marginTop:8 }}>
                <span style={{ fontSize:10, fontWeight:800, color:"#aaa", letterSpacing:"0.06em", marginRight:2 }}>RATE IT</span>
                {RATINGS.map(r => {
                  const on = entry?.rating === r.value;
                  return (
                    <button key={r.value} title={r.label} onClick={() => onChange({ ...entry, sets, rating: on ? null : r.value })}
                      style={{ width:30, height:30, borderRadius:"50%", border:`1.5px solid ${on ? "#0a0a0a" : "#e5e5e5"}`, background:on ? "#0a0a0a" : "#fff", color:on ? "#fff" : "#888", fontSize:12, fontWeight:800, fontFamily:"inherit", cursor:"pointer", padding:0 }}>
                      {r.value}
                    </button>
                  );
                })}
                <span style={{ fontSize:10, color:"#aaa", marginLeft:2 }}>{entry?.rating ? ratingLabel(entry.rating) : "optional"}</span>
              </div>
            </>
          )}
        </div>
      )}

      {confirmSwap && (
        <div onClick={() => setConfirmSwap(null)} style={{ position:"fixed", inset:0, background:"rgba(0,0,0,0.5)", zIndex:200, display:"flex", alignItems:"flex-end" }}>
          <div onClick={e => e.stopPropagation()} style={{ width:"100%", background:"#fff", borderRadius:"18px 18px 0 0", padding:"24px 20px 40px", fontFamily:"Barlow,sans-serif" }}>
            <div style={{ fontSize:17, fontWeight:900, color:"#0a0a0a", marginBottom:6 }}>Replace {ex.name} permanently?</div>
            <div style={{ fontSize:12, color:"#888", marginBottom:20, lineHeight:1.5 }}>
              <strong>{confirmSwap.name}</strong> will take the place of <strong>{ex.name}</strong> in <strong>{dayLabel}</strong> every session from now on, with the same sets and rep target. {ex.name}'s history is kept.
            </div>
            <button onClick={() => { const c = confirmSwap; setConfirmSwap(null); onMakeSubPermanent(c.id, c.name); }} style={{ width:"100%", padding:13, background:"#7c3aed", color:"#fff", border:"none", borderRadius:12, fontFamily:"inherit", fontSize:14, fontWeight:800, cursor:"pointer", marginBottom:10 }}>
              Yes, replace it
            </button>
            <button onClick={() => setConfirmSwap(null)} style={{ width:"100%", padding:13, background:"none", border:"1.5px solid #e8e8e8", borderRadius:12, fontFamily:"inherit", fontSize:14, fontWeight:700, color:"#888", cursor:"pointer" }}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {dupCheck && (
        <DuplicateExerciseModal
          rawName={dupCheck.rawName}
          candidates={dupCheck.candidates}
          onMerge={candidate => { onChange({ ...entry, sets, isSub:true, subName:candidate.name, subExerciseId:candidate.id }); setDupCheck(null); }}
          onKeepSeparate={() => {
            const id = slugify(dupCheck.rawName), name = titleCase(dupCheck.rawName);
            onChange({ ...entry, sets, isSub:true, subName:name, subExerciseId:id });
            if (onSaveExercise) onSaveExercise({ id, name, trackingType: ex.trackingType, exType: ex.exType, createdAt: Date.now() });
            setDupCheck(null);
          }}
          onClose={() => setDupCheck(null)}
        />
      )}
    </div>
  );
}
