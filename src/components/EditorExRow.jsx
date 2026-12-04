import { useState } from "react";
import { TRACK, EX_TYPES, MUSCLE_GROUPS, inferMuscleGroup, resolveMuscleGroup, inferAlsoWorks, unilateralSide, inp, titleCase, slugify } from "../constants";
import DuplicateExerciseModal from "./DuplicateExerciseModal";
import ExerciseAutocomplete from "./ExerciseAutocomplete";

export default function EditorExRow({ ex, onUpdate, onDelete, onGripStart, elRef, isDragging, findExerciseCandidates, onSaveExercise, classifyNewExercise, exerciseNameOptions, defaultEffortScale }) {
  const [open, setOpen] = useState(false);
  const [dupCheck, setDupCheck] = useState(null);
  const [classifying, setClassifying] = useState(false);
  const track = TRACK.find(t => t.key === ex.trackingType) || TRACK[0];

  const resolveName = async (rawName) => {
    if (!rawName?.trim() || !findExerciseCandidates) return;
    const { exact, candidates } = findExerciseCandidates(rawName);
    if (exact) {
      if (exact.id !== ex.exerciseId) onUpdate({ ...ex, name: exact.name, exerciseId: exact.id, trackingType: exact.trackingType, exType: exact.exType, muscleGroup: exact.muscleGroup || inferMuscleGroup(exact.name) });
      return;
    }
    if (candidates.length > 0) {
      setDupCheck({ rawName, candidates });
      return;
    }
    // No local match — ask the AI before assuming this is genuinely a new
    // exercise (catches a differently-phrased name for one you already have).
    if (classifyNewExercise) {
      setClassifying(true);
      const { muscleGroup, duplicateEntry } = await classifyNewExercise(rawName);
      setClassifying(false);
      if (duplicateEntry) { setDupCheck({ rawName, candidates: [duplicateEntry] }); return; }
      const id = slugify(rawName), name = titleCase(rawName);
      const resolvedGroup = muscleGroup || inferMuscleGroup(name);
      onUpdate({ ...ex, name, exerciseId: id, muscleGroup: resolvedGroup });
      if (onSaveExercise) onSaveExercise({ id, name, trackingType: ex.trackingType, exType: ex.exType, muscleGroup: resolvedGroup, createdAt: Date.now() });
      return;
    }
    const id = slugify(rawName);
    const name = titleCase(rawName);
    const muscleGroup = ex.muscleGroup || inferMuscleGroup(name);
    onUpdate({ ...ex, name, exerciseId: id, muscleGroup });
    if (onSaveExercise) onSaveExercise({ id, name, trackingType: ex.trackingType, exType: ex.exType, muscleGroup, createdAt: Date.now() });
  };
  return (
    <div ref={elRef} style={{ background:isDragging?"#eff6ff":"#fff", border:`1.5px solid ${isDragging?"#2563eb":"#e8e8e8"}`, borderRadius:10, marginBottom:7, overflow:"hidden", opacity:isDragging?0.85:1 }}>
      <div style={{ display:"flex", alignItems:"center", gap:8, padding:"11px 12px" }}>
        <div onMouseDown={e=>onGripStart(ex.id,e)} onTouchStart={e=>onGripStart(ex.id,e)} style={{ cursor:"grab", color:"#ccc", fontSize:18, padding:"2px 4px", flexShrink:0, userSelect:"none", touchAction:"none" }}>⠿</div>
        <div style={{ flex:1, fontSize:13, fontWeight:700, color:"#0a0a0a" }}>{ex.name || <span style={{ color:"#bbb", fontStyle:"italic", fontWeight:400 }}>Unnamed</span>}</div>
        <div style={{ fontSize:11, color:"#bbb", flexShrink:0 }}>{ex.sets}s · {track.label}</div>
        <button onClick={() => setOpen(o=>!o)} style={{ background:"none", border:"none", fontSize:14, cursor:"pointer", padding:"0 4px" }}>{open?"−":"✏️"}</button>
        <button onClick={onDelete} style={{ background:"none", border:"1px solid #e8e8e8", borderRadius:6, color:"#bbb", width:26, height:26, cursor:"pointer", display:"flex", alignItems:"center", justifyContent:"center", fontSize:14 }}>×</button>
      </div>
      {open && (
        <div style={{ padding:"0 12px 12px", borderTop:"1px solid #e8e8e8" }}>
          <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:8, marginTop:10 }}>
            <div style={{ gridColumn:"1/-1" }}>
              <label style={{ fontSize:10, color:"#bbb", fontWeight:700, display:"block", marginBottom:4 }}>EXERCISE NAME {classifying && <span style={{ color:"#2563eb", fontWeight:600, textTransform:"none", letterSpacing:0 }}>· checking...</span>}</label>
              <ExerciseAutocomplete
                value={ex.name}
                onChange={v => onUpdate({...ex, name:v})}
                onSelect={v => { onUpdate({...ex, name:v}); resolveName(v); }}
                onBlur={v => resolveName(v)}
                options={exerciseNameOptions}
                placeholder="Exercise name"
              />
            </div>
            <div>
              <label style={{ fontSize:10, color:"#bbb", fontWeight:700, display:"block", marginBottom:4 }}>SETS</label>
              <input type="number" min={1} max={10} value={ex.sets} onChange={e=>onUpdate({...ex, sets:parseInt(e.target.value)||1})} style={inp} />
            </div>
            <div>
              <label style={{ fontSize:10, color:"#bbb", fontWeight:700, display:"block", marginBottom:4 }}>TRACKED BY</label>
              <select value={ex.trackingType} onChange={e=>onUpdate({...ex, trackingType:e.target.value})} style={{ ...inp, cursor:"pointer" }}>
                {TRACK.map(t => <option key={t.key} value={t.key}>{t.label}</option>)}
              </select>
            </div>
            <div>
              <label style={{ fontSize:10, color:"#bbb", fontWeight:700, display:"block", marginBottom:4 }}>EXERCISE TYPE</label>
              <select value={ex.exType || "compound"} onChange={e=>onUpdate({...ex, exType:e.target.value})} style={{ ...inp, cursor:"pointer" }}>
                {EX_TYPES.map(t => <option key={t.key} value={t.key}>{t.label}</option>)}
              </select>
            </div>
            <div>
              <label style={{ fontSize:10, color:"#bbb", fontWeight:700, display:"block", marginBottom:4 }}>MUSCLE GROUP</label>
              <select value={resolveMuscleGroup(ex.name, ex.muscleGroup)} onChange={e=>onUpdate({...ex, muscleGroup:e.target.value})} style={{ ...inp, cursor:"pointer" }}>
                {MUSCLE_GROUPS.map(g => <option key={g} value={g}>{g}</option>)}
              </select>
            </div>
            {(() => {
              // Other muscles this lift also works — counted when judging
              // what was already worked earlier in a workout.
              const main = resolveMuscleGroup(ex.name, ex.muscleGroup);
              const also = Array.isArray(ex.alsoWorks) ? ex.alsoWorks : inferAlsoWorks(ex.name, main);
              const toggle = g => onUpdate({ ...ex, alsoWorks: also.includes(g) ? also.filter(x => x !== g) : [...also, g] });
              return (
                <div style={{ gridColumn:"1/-1" }}>
                  <label style={{ fontSize:10, color:"#bbb", fontWeight:700, display:"block", marginBottom:4 }}>
                    ALSO WORKS {Array.isArray(ex.alsoWorks) && <button onClick={() => onUpdate({ ...ex, alsoWorks: null })} style={{ background:"none", border:"none", color:"#2563eb", fontSize:10, fontWeight:700, cursor:"pointer", padding:0, marginLeft:6 }}>reset to auto</button>}
                  </label>
                  <div style={{ display:"flex", flexWrap:"wrap", gap:5 }}>
                    {MUSCLE_GROUPS.filter(g => g !== main && g !== "Other").map(g => {
                      const on = also.includes(g);
                      return <button key={g} onClick={() => toggle(g)} style={{ padding:"4px 9px", borderRadius:999, fontSize:11, fontWeight:700, fontFamily:"inherit", cursor:"pointer", background:on ? "#0a0a0a" : "#fff", color:on ? "#fff" : "#888", border:`1px solid ${on ? "#0a0a0a" : "#e5e5e5"}` }}>{g}</button>;
                    })}
                  </div>
                </div>
              );
            })()}
            <div>
              <label style={{ fontSize:10, color:"#bbb", fontWeight:700, display:"block", marginBottom:4 }}>TARGET {track.label.toUpperCase()}</label>
              <input value={ex.target} onChange={e=>onUpdate({...ex, target:e.target.value})} style={inp} placeholder="e.g. 8–12" />
            </div>
            <div>
              <label style={{ fontSize:10, color:"#bbb", fontWeight:700, display:"block", marginBottom:4 }}>EFFORT TRACKING</label>
              <select value={ex.effortScale || defaultEffortScale || "rir"} onChange={e=>onUpdate({...ex, effortScale:e.target.value})} style={{ ...inp, cursor:"pointer" }}>
                <option value="rir">RIR — Reps in Reserve</option>
                <option value="rpe">RPE — Rate of Perceived Exertion</option>
                <option value="none">None</option>
              </select>
            </div>
            <div style={{ gridColumn:"1/-1" }}>
              <label style={{ fontSize:10, color:"#bbb", fontWeight:700, display:"block", marginBottom:4 }}>BODY WEIGHT IN THIS LIFT</label>
              <select value={ex.bodyweightMode || "auto"} onChange={e=>onUpdate({...ex, bodyweightMode: e.target.value === "auto" ? null : e.target.value})} style={{ ...inp, cursor:"pointer" }}>
                <option value="auto">Auto (guessed from the name and your sets)</option>
                <option value="full">Whole body — pull-ups, dips, muscle-ups, HSPU</option>
                <option value="partial">Part of body — push-ups, rows, pelican curls</option>
                <option value="none">Not a bodyweight lift</option>
              </select>
              <div style={{ fontSize:10, color:"#bbb", marginTop:4, lineHeight:1.4 }}>Whole body counts your body weight (Settings) + added weight. Part of body compares reps at the same level and added weight.</div>
            </div>
            {!ex.isSuperset && (
              <label style={{ display:"flex", alignItems:"center", gap:8, gridColumn:"1/-1", cursor:"pointer" }}>
                <input type="checkbox" checked={!!ex.unilateral} onChange={e=>onUpdate({...ex, unilateral:e.target.checked})} style={{ width:15, height:15 }} />
                <span style={{ fontSize:12, color:"#888", fontWeight:600 }}>Single {unilateralSide(resolveMuscleGroup(ex.name, ex.muscleGroup)).toLowerCase()} — logs to its own history</span>
              </label>
            )}
            <label style={{ display:"flex", alignItems:"center", gap:8, gridColumn:"1/-1", cursor:"pointer" }}>
              <input type="checkbox" checked={ex.hasDrop} onChange={e=>onUpdate({...ex, hasDrop:e.target.checked})} style={{ width:15, height:15 }} />
              <span style={{ fontSize:12, color:"#888", fontWeight:600 }}>Include drop set</span>
            </label>
            {ex.hasDrop && (
              <label style={{ display:"flex", alignItems:"center", gap:6, gridColumn:"1/-1", fontSize:12, color:"#888", fontWeight:600 }}>
                Drop weight by
                <input type="number" inputMode="numeric" value={ex.dropPct ?? 50} onChange={e=>onUpdate({...ex, dropPct: e.target.value === "" ? null : Number(e.target.value)})} style={{ ...inp, width:64, padding:"5px 8px" }} />
                %
              </label>
            )}
            <div style={{ gridColumn:"1/-1" }}>
              <label style={{ fontSize:10, color:"#bbb", fontWeight:700, display:"block", marginBottom:4 }}>NOTES</label>
              <textarea value={ex.notes} onChange={e=>onUpdate({...ex, notes:e.target.value})} rows={2} style={{ ...inp, resize:"none", fontFamily:"inherit", fontSize:12 }} placeholder="Cues or instructions..." />
            </div>
          </div>
        </div>
      )}

      {dupCheck && (
        <DuplicateExerciseModal
          rawName={dupCheck.rawName}
          candidates={dupCheck.candidates}
          onMerge={candidate => { onUpdate({ ...ex, name: candidate.name, exerciseId: candidate.id, trackingType: candidate.trackingType, exType: candidate.exType, muscleGroup: candidate.muscleGroup || inferMuscleGroup(candidate.name) }); setDupCheck(null); }}
          onKeepSeparate={() => {
            const id = slugify(dupCheck.rawName), name = titleCase(dupCheck.rawName);
            const muscleGroup = ex.muscleGroup || inferMuscleGroup(name);
            onUpdate({ ...ex, name, exerciseId: id, muscleGroup });
            if (onSaveExercise) onSaveExercise({ id, name, trackingType: ex.trackingType, exType: ex.exType, muscleGroup, createdAt: Date.now() });
            setDupCheck(null);
          }}
          onClose={() => setDupCheck(null)}
        />
      )}
    </div>
  );
}
