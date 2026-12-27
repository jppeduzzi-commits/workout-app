import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import { TODAY, TODAYFMT, fmtDate, parseDateStr, AUTO_LOG_HOURS, copy, inferMuscleGroup, resolveMuscleGroup, inferAlsoWorks } from "../constants";
import { sumReps, bwSavedNames } from "../utils";
import { analyzeExercise, annotateGroupPositions, bestScoreOf } from "../progress";
import { phaseProgress, phaseLine } from "./PhasesCard";
import { RATINGS, ratingFields } from "../ratings";
import { fbLoadSessions, fbSaveSessions, fbLoadDraft, fbSaveDraft, fbClearDraft, fbAppendExerciseLog, fbRecordSubUsage, fbPostCommunity } from "../db";
import ExerciseLogRow from "./ExerciseLogRow";
import AnalysisScreen from "./AnalysisScreen";
import AddModal from "./AddModal";
import RestTimer from "./RestTimer";

// History newest first. Several sessions can share a date (logged twice in a
// day): the one logged later — later in the log — counts as newer.
const newestFirst = log => (log || []).map((e, i) => ({ e, i }))
  .sort((a, b) => ((parseDateStr(b.e.date)?.getTime() || 0) - (parseDateStr(a.e.date)?.getTime() || 0)) || (b.i - a.i))
  .map(x => x.e);

export default function WorkoutScreen({ userName, splitId, program, days, onBack, initDay, effortScale, autoLog, exerciseCatalog, splits, findExerciseCandidates, onSaveExercise, onCorrectExerciseLog, onRefreshCatalog, onAddExerciseToDay, onReorderDay, onReplaceExercise, bodyweights, phases, community, splitName, classifyNewExercise, exerciseNameOptions }) {
  const [activeDay, setActiveDay] = useState(initDay);
  const [sessions, setSessions] = useState([]);
  const [current, setCurrent] = useState({});
  // Exercises added mid-session via "+ Add exercise" that are logged for
  // today only — never written into the split's program. Restored from the
  // session/draft they were saved under, cleared once a fresh day is opened.
  const [extraExercises, setExtraExercises] = useState([]);
  // Display order for this session only (exercise slot ids), set by dragging
  // a card's ⠿ handle. Null = the program's own order. Logs still record each
  // exercise's position in the program, so moving things never breaks
  // editing a past session.
  const [order, setOrder] = useState(null);
  const [dragId, setDragId] = useState(null);
  const [overIdx, setOverIdx] = useState(null);
  // A finished drag waiting on "just this session" vs. "permanent".
  const [pendingMove, setPendingMove] = useState(null);
  const cardRefs = useRef({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const [draftError, setDraftError] = useState(false);
  // Today's in-progress draft, stashed while editing the last session so
  // cancel/save restores it instead of silently dropping it.
  const stashedDraft = useRef(null);
  // Set when the session doc saved but the per-exercise history appends
  // didn't — a retry then only redoes the appends (idempotent), never
  // logs the session twice.
  const pendingAppend = useRef(null);
  const [saved, setSaved] = useState(false);
  const [autoSaved, setAutoSaved] = useState(false);
  const [autoLoggedMsg, setAutoLoggedMsg] = useState("");
  const [analysisEx, setAnalysisEx] = useState(null);
  const [confirmLog, setConfirmLog] = useState(false);
  // Second step of the log pop-up: "How was this workout?" (optional).
  const [rateStep, setRateStep] = useState(false);
  const [editingSession, setEditingSession] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [pendingNewExercise, setPendingNewExercise] = useState(null);
  const autoSaveTimer = useRef(null);
  // On-device mirror of the in-progress draft, so a reload / app kill /
  // dead connection mid-workout never loses entered sets even if the
  // Firestore draft write didn't land.
  const localDraftKey = `stack_draft_${userName}_${splitId}_${activeDay}`;
  const saveLocalDraft = (entries, extras, ord) => {
    try { localStorage.setItem(localDraftKey, JSON.stringify({ entries, extraExercises: extras, order: ord, savedAt: Date.now() })); } catch {}
  };
  const clearLocalDraft = () => { try { localStorage.removeItem(localDraftKey); } catch {} };
  const programDays = days?.length ? days : Object.keys(program);
  const curDay      = program[activeDay];
  const lastSession = sessions[sessions.length - 1] || null;
  // Program-defined exercises plus anything added just for this session —
  // the single source of truth for rendering and for logging/correcting history.
  const allExercises = [...(curDay?.exercises || []), ...extraExercises];
  const orderedExercises = order
    ? [...allExercises].sort((a, b) => {
        const ia = order.indexOf(a.id), ib = order.indexOf(b.id);
        return (ia < 0 ? Infinity : ia) - (ib < 0 ? Infinity : ib);
      })
    : allExercises;

  useEffect(() => {
    if (!userName || !splitId) return;
    let cancelled = false;
    clearTimeout(autoSaveTimer.current);
    setLoading(true); setLoadError(false); setSaveError(null); setCurrent({}); setExtraExercises([]); setOrder(null); setEditingSession(false);
    // Catalog-backed "last time" data (prevEntry below) is otherwise only
    // fetched once when the app first boots, so a device that keeps the app
    // alive in the background for days (common on Android) can show stale
    // or missing "LAST" numbers even though session history itself — which
    // is always fetched fresh — is fine. Refetch it every time a day is
    // opened so it's never more stale than the session list.
    onRefreshCatalog?.();
    Promise.all([
      fbLoadSessions(userName, splitId, activeDay),
      fbLoadDraft(userName, splitId, activeDay),
    ]).then(async ([s, { draft, savedAt }]) => {
      if (cancelled) return; // day switched while loading — stale data must not land
      setSessions(s);
      // Drafts were historically just a flat entries map; `.entries` is only
      // present on drafts saved by the mid-session "add exercise" feature.
      const draftEntries = draft?.entries || draft || {};
      const draftExtras  = draft?.extraExercises || [];
      const hasMeaningfulData = Object.values(draftEntries).some(e => e?.sets?.some(s => s.weight || s.perf || s.reps || s.laps || s.bw || s.weight2 || s.perf2 || s.bw2));
      const thresholdMs = AUTO_LOG_HOURS * 3600000;
      // A draft identical to an already-logged session means logging landed
      // but clearing the draft didn't — never log it a second time.
      const alreadyLogged = hasMeaningfulData && s.some(sess => JSON.stringify(sess.entries || {}) === JSON.stringify(draftEntries));
      if (alreadyLogged) {
        fbClearDraft(userName, splitId, activeDay).catch(() => {});
        try { localStorage.removeItem(`stack_draft_${userName}_${splitId}_${activeDay}`); } catch {}
      }
      const shouldAutoLog = !alreadyLogged && autoLog !== false && savedAt && hasMeaningfulData && (Date.now() - savedAt) > thresholdMs;
      if (shouldAutoLog) {
        const d = new Date(savedAt);
        const dateStr = `${d.getMonth()+1}/${d.getDate()}/${String(d.getFullYear()).slice(2)}`;
        const nextSessions = [...s, { date: dateStr, entries: draftEntries, extraExercises: draftExtras }];
        // Mirror into each exercise's history, same as "Log session" does —
        // auto-logged sessions used to be left out of "last time" and progress.
        // Auto-logged workouts have no workout rating.
        const autoList = [...(program[activeDay]?.exercises || []), ...draftExtras];
        const draftOrder = draft?.order || [];
        const doneOrder = draftOrder.length ? [...autoList].sort((a, b) => {
          const ia = draftOrder.indexOf(a.id), ib = draftOrder.indexOf(b.id);
          return (ia < 0 ? Infinity : ia) - (ib < 0 ? Infinity : ib);
        }) : autoList;
        const autoCtx = workoutContext(doneOrder, draftEntries);
        try {
          // Draft is cleared only after the session AND its history appends
          // land — clearing first (the old order) lost the workout entirely
          // when a write failed.
          const appends = [];
          autoList.forEach((ex, index) => {
            const entry = draftEntries[ex.id];
            if (!entry?.sets?.some(st => st.weight || st.perf || st.weight2 || st.perf2 || st.bw || st.bw2)) return;
            const targetId = entry.subExerciseId || ex.exerciseId;
            if (!targetId) return;
            const logEntry = { date: dateStr, splitId, dayKey: activeDay, exerciseIndex: index, ...(autoCtx[ex.id] || {}), sets: entry.sets, note: entry.note || null, ...ratingFields(entry, null), isSub: entry.isSub || false, subName: entry.subName || null, repCounter: entry.repCounter || false, repGoal: entry.repCounter ? (entry.repGoal || null) : null, repTotal: entry.repCounter ? sumReps(entry.sets) : null };
            appends.push(() => fbAppendExerciseLog(userName, targetId, logEntry));
          });
          await fbSaveSessions(userName, splitId, activeDay, nextSessions);
          // From here a failure must not re-log the session: pendingAppend
          // lets LOG SESSION finish only the history appends.
          pendingAppend.current = { appends, next: nextSessions, date: dateStr, entries: draftEntries, ordered: doneOrder, rating: null, dayKey: activeDay, splitId };
          await Promise.all(appends.map(fn => fn()));
          pendingAppend.current = null;
          await fbClearDraft(userName, splitId, activeDay).catch(() => {});
          try { localStorage.removeItem(`stack_draft_${userName}_${splitId}_${activeDay}`); } catch {}
          if (cancelled) return;
          postToCommunity(doneOrder, draftEntries, dateStr, null);
          setSessions(nextSessions);
          const hoursAgo = Math.round((Date.now() - savedAt) / 3600000);
          setAutoLoggedMsg(`✓ Auto-logged ${activeDay} from ${hoursAgo}h ago`);
          setTimeout(() => setAutoLoggedMsg(""), 5000);
        } catch (e) {
          // Keep the draft in front of the user to log by hand rather than
          // dropping it; sessions state is untouched.
          console.error("auto-log:", e);
          if (cancelled) return;
          setCurrent(draftEntries);
          setExtraExercises(draftExtras);
          setSaveError("Couldn't auto-log that older draft — it's restored below so you can log it yourself. Nothing was lost.");
        }
      } else if (hasMeaningfulData && !alreadyLogged) {
        setCurrent(draftEntries);
        setExtraExercises(draftExtras);
      } else {
        // No usable Firestore draft — restore the on-device mirror if one
        // exists (e.g. the app was closed before the draft write landed).
        try {
          const local = JSON.parse(localStorage.getItem(`stack_draft_${userName}_${splitId}_${activeDay}`) || "null");
          const localEntries = local?.entries || {};
          if (Object.values(localEntries).some(e => e?.sets?.some(st => st.weight || st.perf || st.reps || st.bw))) {
            setCurrent(localEntries);
            setExtraExercises(local.extraExercises || []);
            if (local.order) setOrder(local.order);
          }
        } catch {}
      }
      // A session-only order survives a reload until that session is logged.
      if (!shouldAutoLog && draft?.order && (hasMeaningfulData || (savedAt && Date.now() - savedAt < thresholdMs))) setOrder(draft.order);
      setLoading(false);
    }).catch(e => {
      if (cancelled) return;
      console.error("WorkoutScreen load:", e);
      setLoading(false);
      setLoadError(true);
    });
    return () => { cancelled = true; clearTimeout(autoSaveTimer.current); };
  }, [userName, splitId, activeDay, loadAttempt]);

  const currentRef = useRef({});
  useEffect(() => { currentRef.current = current; }, [current]);
  const handleChange = useCallback((exId, val) => {
    const next = { ...currentRef.current, [exId]: val };
    currentRef.current = next;
    setCurrent(next);
    // Don't autosave into the "today" draft while editing a past session —
    // abandoning the edit shouldn't leave stray data that later auto-logs.
    if (!editingSession) {
      saveLocalDraft(next, extraExercises, order);
      clearTimeout(autoSaveTimer.current);
      autoSaveTimer.current = setTimeout(async () => {
        try {
          await fbSaveDraft(userName, splitId, activeDay, { entries: next, extraExercises, order });
          setDraftError(false);
          setAutoSaved(true);
          setTimeout(() => setAutoSaved(false), 1500);
        } catch (e) {
          // The on-device mirror still has it; say so instead of "saved".
          console.error("draft save:", e);
          setDraftError(true);
        }
      }, 800);
    }
    setSaved(false);
  }, [userName, splitId, activeDay, editingSession, extraExercises, order]);

  // "+ Add exercise": AddModal builds the slot, then a scope choice decides
  // whether it's a one-off for today's log or should stick to the program.
  const handleAddExerciseBuilt = (ex) => {
    setShowAddModal(false);
    setPendingNewExercise(ex);
  };

  const confirmAddToday = () => {
    if (!pendingNewExercise) return;
    const next = [...extraExercises, pendingNewExercise];
    setExtraExercises(next);
    if (!editingSession) fbSaveDraft(userName, splitId, activeDay, { entries: current, extraExercises: next, order }).catch(() => setDraftError(true));
    setPendingNewExercise(null);
  };

  const confirmAddPermanent = async () => {
    if (!pendingNewExercise) return;
    try {
      await onAddExerciseToDay?.(activeDay, pendingNewExercise);
      setPendingNewExercise(null);
    } catch (e) {
      console.error("add permanent:", e);
      setSaveError("Couldn't add that exercise to the program — check your connection and try again.");
      setPendingNewExercise(null);
    }
  };

  const handleRemoveExtra = (exId) => {
    const next = extraExercises.filter(e => e.id !== exId);
    setExtraExercises(next);
    const nextCurrent = { ...current }; delete nextCurrent[exId];
    setCurrent(nextCurrent);
    if (!editingSession) fbSaveDraft(userName, splitId, activeDay, { entries: nextCurrent, extraExercises: next, order }).catch(() => setDraftError(true));
  };

  // Drag to reorder: hold a card's ⠿ handle and move it. On release the new
  // order shows straight away, then asks whether to keep it just for this
  // session or save it to the program.
  useEffect(() => {
    if (!dragId) return;
    const list = orderedExercises;
    const move = cy => {
      let f = list.length - 1;
      for (let i = 0; i < list.length; i++) {
        const el = cardRefs.current[list[i].id];
        if (!el) continue;
        const r = el.getBoundingClientRect();
        if (cy < r.top + r.height / 2) { f = i; break; }
      }
      setOverIdx(f);
    };
    const mm  = e => move(e.clientY);
    const tm  = e => { e.preventDefault(); move(e.touches[0].clientY); };
    const end = () => {
      const from = list.findIndex(x => x.id === dragId);
      if (from !== -1 && overIdx !== null && from !== overIdx) {
        const ids = list.map(x => x.id);
        const [id] = ids.splice(from, 1);
        ids.splice(overIdx, 0, id);
        setPendingMove({ prevOrder: order, ids, name: list[from].name });
        setOrder(ids);
      }
      setDragId(null); setOverIdx(null);
    };
    window.addEventListener("mousemove", mm); window.addEventListener("touchmove", tm, { passive:false });
    window.addEventListener("mouseup", end); window.addEventListener("touchend", end);
    return () => {
      window.removeEventListener("mousemove", mm); window.removeEventListener("touchmove", tm);
      window.removeEventListener("mouseup", end); window.removeEventListener("touchend", end);
    };
  }, [dragId, overIdx, orderedExercises, order]);

  // While dragging, preview where the card will land.
  const displayExercises = (() => {
    const from = dragId ? orderedExercises.findIndex(x => x.id === dragId) : -1;
    if (from === -1 || overIdx === null || from === overIdx) return orderedExercises;
    const n = [...orderedExercises]; const [item] = n.splice(from, 1); n.splice(overIdx, 0, item); return n;
  })();

  const keepMoveForSession = () => {
    if (!pendingMove) return;
    if (!editingSession) fbSaveDraft(userName, splitId, activeDay, { entries: current, extraExercises, order: pendingMove.ids }).catch(() => setDraftError(true));
    setPendingMove(null);
  };
  // Saves the new order of the program's own exercises to the split; ones
  // added just for today stay where you put them for this session only.
  const keepMovePermanent = async () => {
    if (!pendingMove) return;
    const ids = pendingMove.ids;
    setPendingMove(null);
    if (!editingSession) fbSaveDraft(userName, splitId, activeDay, { entries: current, extraExercises, order: ids }).catch(() => setDraftError(true));
    await onReorderDay?.(activeDay, ids).catch(e => { console.error(e); setSaveError("That order didn't save to the program — it's kept for this session."); });
  };
  const undoMove = () => {
    if (!pendingMove) return;
    setOrder(pendingMove.prevOrder);
    setPendingMove(null);
  };

  const catalogById = useMemo(() => {
    const m = {};
    (exerciseCatalog || []).forEach(e => { m[e.id] = e; });
    return m;
  }, [exerciseCatalog]);

  // Muscle group of a catalog exercise (its own, else guessed from the name).
  const groupOf = useCallback(ex => resolveMuscleGroup(ex?.name || "", ex?.muscleGroup), []);
  // Other muscles a lift also works: the program's setting for it, else a guess.
  const alsoById = useMemo(() => {
    const m = {};
    Object.values(program || {}).forEach(day => (day?.exercises || []).forEach(x => {
      if (x.exerciseId && Array.isArray(x.alsoWorks) && !m[x.exerciseId]) m[x.exerciseId] = x.alsoWorks;
    }));
    return m;
  }, [program]);
  const alsoOf = useCallback((ex, group) => alsoById[ex?.id] ?? inferAlsoWorks(ex?.name || "", group), [alsoById]);
  // History with each entry's muscle-group position filled in (1st chest…).
  const annotatedCatalog = useMemo(() => annotateGroupPositions(exerciseCatalog || [], groupOf, alsoOf), [exerciseCatalog, groupOf, alsoOf]);
  const annotatedById = useMemo(() => Object.fromEntries(annotatedCatalog.map(e => [e.id, e])), [annotatedCatalog]);

  // Where each exercise sat in today's workout, in the order actually done:
  // { order, group, groupPos } — saved with its history entry.
  // Community post for a logged workout (only when sharing — Settings →
  // Community). Each exercise: its sets, and whether it beat last time on the
  // same score the PR tag uses. No undefined values (Firestore rejects them).
  const postToCommunity = (exList, entries, dateStr, rating) => {
    if (!community) return;
    const exercises = [];
    exList.forEach(ex => {
      const e = entries[ex.id];
      const sets = (e?.sets || []).filter(st => String(st.perf || "").trim() !== "")
        .map(st => ({ w: st.weight || null, r: String(st.perf), bw: !!st.bw, lvl: st.level || null }));
      if (!sets.length) return;
      const targetId = e.subExerciseId || ex.exerciseId;
      const prog = progressById[targetId];
      const series = prog?.weightedSeries || [];
      const prev = series.length ? series[series.length - 1].score : null;
      const today = bestScoreOf(e.sets, { trackingType: ex.trackingType, fillRIR: prog?.fillRIR ?? 1, bodyLbs: prog?.combinedBodyweight ? prog.currentBodyLbs : null });
      exercises.push({ name: String((e.isSub && e.subName) || ex.name || "").trim(), sets, pr: !!(today && prev > 0 && today.score > prev), rating: e.rating || null });
    });
    if (!exercises.length) return;
    fbPostCommunity({ name: userName, ts: Date.now(), date: dateStr, split: splitName || null, day: curDay?.label || activeDay, rating: rating || null, exercises });
  };

  const workoutContext = (exList, entries) => {
    const worked = {}, out = {};
    exList.forEach((ex, order) => {
      const e = entries[ex.id];
      if (!e?.sets?.some(st => st.weight || st.perf || st.weight2 || st.perf2 || st.bw || st.bw2)) return;
      const targetId = e.subExerciseId || ex.exerciseId;
      const target = catalogById[targetId] || { id: targetId, name: e.subName || ex.name, muscleGroup: e.subExerciseId ? null : ex.muscleGroup };
      const group = groupOf(target);
      out[ex.id] = { order, group, groupPos: (worked[group] || 0) + 1 };
      [group, ...(alsoOf(target, group) || [])].forEach(g => { worked[g] = (worked[g] || 0) + 1; });
    });
    return out;
  };

  // Progress per exercise from its logged history (docs/progression-spec.md).
  // Computed only from completed sessions, so it never changes mid-workout.
  const progressById = useMemo(() => {
    const m = {};
    // An exercise's "body weight in this lift" setting lives on its program slot.
    const modeById = {};
    Object.values(program || {}).forEach(day => (day?.exercises || []).forEach(x => {
      if (x.exerciseId && x.bodyweightMode && !modeById[x.exerciseId]) modeById[x.exerciseId] = x.bodyweightMode;
    }));
    annotatedCatalog.forEach(e => { if (e.log?.length) m[e.id] = analyzeExercise({ ...e, bodyweightMode: modeById[e.id] }, { bodyweights, phases }); });
    return m;
  }, [annotatedCatalog, bodyweights, program, phases]);
  // The running training phase (Settings → Training phases), if any.
  const currentPhase = useMemo(() => phaseProgress(phases || []), [phases]);

  // Global, cross-split history lookup by exerciseId — not scoped to this split/day.
  const getPrev = (exerciseId) => {
    if (!exerciseId) return null;
    const log = catalogById[exerciseId]?.log || [];
    if (log.length === 0) return null;
    const latest = newestFirst(log)[0];
    const fromOtherSplit = latest.splitId && latest.splitId !== splitId;
    const viaSplit = fromOtherSplit ? (splits || []).find(s => s.id === latest.splitId)?.name || null : null;
    // An entry logged as a sub *for* some other exercise still holds this
    // exercise's own numbers — only flag it when the sub was something else.
    const ownName = (catalogById[exerciseId]?.name || "").toLowerCase();
    const isSub = !!latest.isSub && (latest.subName || "").toLowerCase() !== ownName;
    return { sets: latest.sets, note: latest.note, rating: latest.rating || null, sessionRating: latest.sessionRating || null, isSub, subName: latest.subName, repCounter: latest.repCounter, repGoal: latest.repGoal, repTotal: latest.repTotal, _viaSplit: viaSplit };
  };

  // Names you've given bodyweight versions of an exercise, most recent
  // first (b = superset exercise B).
  const getSavedBW = (exerciseId) => {
    if (!exerciseId) return { a: [], b: [] };
    const log = newestFirst(catalogById[exerciseId]?.log || []);
    return { a: bwSavedNames(log), b: bwSavedNames(log, "2") };
  };

  // How many sessions in a row (most recent first) this slot was swapped for
  // the same substitute — skipping sessions it wasn't logged in at all — plus
  // the all-time count of that swap. Drives the "make it permanent?" nudge.
  const getSubStreak = (ex) => {
    let sub = null, count = 0;
    for (let i = sessions.length - 1; i >= 0; i--) {
      const e = sessions[i]?.entries?.[ex.id];
      if (!e?.sets?.some(st => st.weight || st.perf || st.bw)) continue;
      if (!e.isSub || !e.subExerciseId || e.subExerciseId === ex.exerciseId) break;
      if (sub && e.subExerciseId !== sub.id) break;
      if (!sub) sub = { id: e.subExerciseId, name: catalogById[e.subExerciseId]?.name || e.subName };
      count++;
    }
    if (!sub) return null;
    const total = Math.max(count, catalogById[ex.exerciseId]?.subCounts?.[sub.id] || 0);
    return { ...sub, count, total };
  };

  const makeSubPermanent = async (ex, subId, subName) => {
    if (!subId || !onReplaceExercise) return;
    try { await onReplaceExercise(activeDay, ex.id, { exerciseId: subId, name: subName }); }
    catch (e) { console.error(e); setSaveError("Couldn't make that swap permanent — check your connection and try again."); return; }
    // Today's entry is no longer a substitution — it's the exercise itself.
    const entry = current[ex.id];
    if (entry?.isSub) handleChange(ex.id, { ...entry, isSub: false, subName: "", subExerciseId: null });
    setAutoLoggedMsg(`✓ ${subName} replaces ${ex.name} in ${curDay?.label || activeDay}`);
    setTimeout(() => setAutoLoggedMsg(""), 5000);
  };

  // Substitution suggestions for one exercise: your own most-used subs for
  // it specifically (from subCounts, recorded whenever a sub gets logged),
  // then other exercises you already have in the same muscle group.
  const getSubSuggestions = (exerciseId) => {
    if (!exerciseId) return { group: null, recent: [], others: [] };
    const entry = catalogById[exerciseId];
    const group = resolveMuscleGroup(entry?.name || "", entry?.muscleGroup);
    const recent = Object.entries(entry?.subCounts || {})
      .filter(([id, count]) => id !== exerciseId && count > 0 && catalogById[id])
      .map(([id, count]) => ({ id, count, name: catalogById[id].name }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);
    const recentIds = new Set(recent.map(r => r.id));
    const others = (exerciseCatalog || [])
      .filter(e => e.id !== exerciseId && !recentIds.has(e.id) && resolveMuscleGroup(e.name, e.muscleGroup) === group)
      .sort((a, b) => (a.name || "").localeCompare(b.name || ""))
      .slice(0, 8)
      .map(e => ({ id: e.id, name: e.name }));
    return { group, recent, others };
  };

  const entryHasData = entry => !!entry?.sets?.some(st => st.weight || st.perf || st.weight2 || st.perf2 || st.bw || st.bw2);
  const hasLoggedData = Object.values(current).some(entryHasData);

  const handleSave = async (rating = null) => {
    setConfirmLog(false); setRateStep(false);
    if (loading || loadError || !curDay) return; // never log over unloaded history
    if (pendingAppend.current && (pendingAppend.current.dayKey !== activeDay || pendingAppend.current.splitId !== splitId)) {
      // Leftover from another day — finishing it here would write that
      // day's sessions over this one. Its draft is still saved there.
      pendingAppend.current = null;
    }
    if (!hasLoggedData && !pendingAppend.current) {
      setSaveError("Nothing logged yet — enter at least one set before logging the session.");
      return;
    }
    setSaving(true); setSaveError(null);
    clearTimeout(autoSaveTimer.current); // a pending autosave must not resurrect the draft after logging
    try {
      if (!pendingAppend.current) {
        const date = TODAY();
        const next = [...sessions, { date, entries: current, extraExercises, ...(rating ? { rating } : {}) }];
        await fbSaveSessions(userName, splitId, activeDay, next);
        // Mirror each logged exercise into the global catalog log, keyed by
        // resolved identity — substitutions redirect to their own exerciseId.
        const ctx = workoutContext(orderedExercises, current);
        const appends = [];
        allExercises.forEach((ex, index) => {
          const entry = current[ex.id];
          if (!entryHasData(entry)) return;
          const targetId = entry.subExerciseId || ex.exerciseId;
          if (!targetId) return;
          const logEntry = { date, splitId, dayKey: activeDay, exerciseIndex: index, ...(ctx[ex.id] || {}), sets: entry.sets, note: entry.note || null, ...ratingFields(entry, rating), isSub: entry.isSub || false, subName: entry.subName || null, repCounter: entry.repCounter || false, repGoal: entry.repCounter ? (entry.repGoal || null) : null, repTotal: entry.repCounter ? sumReps(entry.sets) : null };
          appends.push(() => fbAppendExerciseLog(userName, targetId, logEntry));
          if (entry.isSub && entry.subExerciseId && ex.exerciseId && entry.subExerciseId !== ex.exerciseId) {
            appends.push(() => fbRecordSubUsage(userName, ex.exerciseId, entry.subExerciseId).catch(() => {}));
          }
        });
        pendingAppend.current = { appends, next, date, entries: current, ordered: orderedExercises, rating, dayKey: activeDay, splitId };
      }
      await Promise.all(pendingAppend.current.appends.map(fn => fn()));
      const done = pendingAppend.current;
      pendingAppend.current = null;
      await fbClearDraft(userName, splitId, activeDay).catch(() => {});
      clearLocalDraft();
      postToCommunity(done.ordered, done.entries, done.date, done.rating);
      onRefreshCatalog?.();
      setSessions(done.next); setCurrent({}); currentRef.current = {}; setExtraExercises([]); setOrder(null);
      setSaving(false); setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (e) {
      // Keep everything on screen and in the draft. If the session doc
      // landed but history appends didn't, pendingAppend makes the retry
      // finish only that part.
      console.error("log session:", e);
      setSaving(false);
      setSaveError(pendingAppend.current
        ? "The session saved, but exercise history didn't finish updating. Tap LOG SESSION again to finish — it won't log twice."
        : "Couldn't save — check your connection and tap LOG SESSION again. Your entries are still here and in your draft.");
    }
  };

  // Reopens only the most recently logged session for this day — pre-filled
  // exactly as submitted, so a forgotten exercise or a typo can be fixed
  // without starting a fresh session.
  const handleEditLastSession = () => {
    if (!lastSession) return;
    clearTimeout(autoSaveTimer.current);
    stashedDraft.current = { current, extraExercises, order };
    const entries = copy(lastSession.entries || {});
    setCurrent(entries); currentRef.current = entries;
    setExtraExercises(copy(lastSession.extraExercises || []));
    setEditingSession(true);
  };

  const restoreStashedDraft = () => {
    const stash = stashedDraft.current;
    stashedDraft.current = null;
    setCurrent(stash?.current || {}); currentRef.current = stash?.current || {};
    setExtraExercises(stash?.extraExercises || []);
    setOrder(stash?.order ?? null);
  };

  const handleCancelEdit = () => {
    restoreStashedDraft();
    setEditingSession(false);
  };

  const handleSaveEditedSession = async (rating = null) => {
    setConfirmLog(false); setRateStep(false);
    if (loading || loadError) return;
    setSaving(true); setSaveError(null);
    clearTimeout(autoSaveTimer.current);
    try {
    const lastIdx = sessions.length - 1;
    const oldSession = sessions[lastIdx];
    const nextSessions = sessions.map((sess, idx) => idx === lastIdx
      ? (({ rating: _old, ...rest }) => ({ ...rest, entries: current, extraExercises, ...(rating ? { rating } : {}) }))(sess)
      : sess);
    await fbSaveSessions(userName, splitId, activeDay, nextSessions);

    // Correct each affected exercise's global log in place — the old entry
    // for this exact session gets removed and the new one added, rather than
    // just appending (which would leave the old, now-wrong numbers behind).
    // oldSession's own extraExercises cover anything that was added when it
    // was originally logged, even if since removed from the current edit.
    const exs = [...allExercises, ...(oldSession.extraExercises || [])].filter((ex, i, arr) => arr.findIndex(e => e.id === ex.id) === i);
    const ctx = workoutContext(orderedExercises, current);
    const removalsByExId = {};
    const additionsByExId = {};
    exs.forEach((ex, index) => {
      const oldEntry = oldSession.entries?.[ex.id];
      const newEntry = current[ex.id];
      const oldHasData = oldEntry?.sets?.some(s => s.weight || s.perf || s.weight2 || s.perf2 || s.bw || s.bw2);
      const newHasData = newEntry?.sets?.some(s => s.weight || s.perf || s.weight2 || s.perf2 || s.bw || s.bw2);
      const oldTargetId = oldHasData ? (oldEntry.subExerciseId || ex.exerciseId) : null;
      const newTargetId = newHasData ? (newEntry.subExerciseId || ex.exerciseId) : null;
      if (oldTargetId) {
        (removalsByExId[oldTargetId] = removalsByExId[oldTargetId] || []).push({ splitId, dayKey: activeDay, exerciseIndex: index, date: oldSession.date });
      }
      if (newTargetId) {
        (additionsByExId[newTargetId] = additionsByExId[newTargetId] || []).push({ date: oldSession.date, splitId, dayKey: activeDay, exerciseIndex: index, ...(ctx[ex.id] || {}), sets: newEntry.sets, note: newEntry.note || null, ...ratingFields(newEntry, rating), isSub: newEntry.isSub || false, subName: newEntry.subName || null, repCounter: newEntry.repCounter || false, repGoal: newEntry.repCounter ? (newEntry.repGoal || null) : null, repTotal: newEntry.repCounter ? sumReps(newEntry.sets) : null });
      }
      // Only tally when the sub actually changed from what was there before —
      // re-saving the same edit repeatedly shouldn't keep inflating the count.
      if (newEntry?.isSub && newEntry.subExerciseId && ex.exerciseId && newEntry.subExerciseId !== ex.exerciseId && newEntry.subExerciseId !== oldEntry?.subExerciseId) {
        fbRecordSubUsage(userName, ex.exerciseId, newEntry.subExerciseId).catch(() => {});
      }
    });

    const touchedIds = new Set([...Object.keys(removalsByExId), ...Object.keys(additionsByExId)]);
    for (const exId of touchedIds) {
      const removals = removalsByExId[exId] || [];
      const existingLog = catalogById[exId]?.log || [];
      // Remove only the latest matching entry per removal: two sessions of
      // the same day share date/day/position, and only the last one is being
      // edited — the earlier one must survive.
      const drop = new Set();
      removals.forEach(r => {
        for (let k = existingLog.length - 1; k >= 0; k--) {
          const le = existingLog[k];
          if (!drop.has(k) && le.splitId === r.splitId && le.dayKey === r.dayKey && le.exerciseIndex === r.exerciseIndex && le.date === r.date) { drop.add(k); break; }
        }
      });
      const filtered = existingLog.filter((_, k) => !drop.has(k));
      const nextLog = [...filtered, ...(additionsByExId[exId] || [])];
      if (onCorrectExerciseLog) await onCorrectExerciseLog(exId, nextLog);
    }

    setSessions(nextSessions);
    restoreStashedDraft();
    setEditingSession(false);
    setSaving(false); setSaved(true);
    setTimeout(() => setSaved(false), 2500);
    } catch (e) {
      console.error("save edited session:", e);
      setSaving(false);
      setSaveError("Couldn't save those changes — check your connection and try again. You're still editing, nothing was lost.");
    }
  };

  if (analysisEx) return <AnalysisScreen ex={analysisEx} log={annotatedById[analysisEx.exerciseId]?.log || []} bodyweights={bodyweights} phases={phases} onBack={() => setAnalysisEx(null)} />;

  return (
    <div style={{ fontFamily:"Barlow,sans-serif", display:"flex", flexDirection:"column", height:"100dvh" }}>
      <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", padding:"11px 14px", borderBottom:"1px solid #e8e8e8", background:"#fff", flexShrink:0 }}>
        <div style={{ display:"flex", alignItems:"center", gap:10 }}>
          <button onClick={onBack} style={{ background:"none", border:"none", color:"#bbb", fontSize:20, cursor:"pointer", padding:0 }}>←</button>
          <div>
            <span style={{ fontSize:15, fontWeight:800, color:"#0a0a0a" }}>{userName}</span>
          </div>
        </div>
        {/* In the header, not the list, so it never shifts the field being typed in */}
        <div style={{ fontSize:10, color:draftError ? "#b45309" : "#16a34a", visibility:(autoSaved || draftError)?"visible":"hidden" }}>{draftError ? "● Draft on this device only" : "● Draft saved"}</div>
      </div>

      <div style={{ display:"flex", gap:6, padding:"9px 14px", overflowX:"auto", borderBottom:"1px solid #e8e8e8", background:"#fff", flexShrink:0 }}>
        {programDays.map(dk => (
          <button key={dk} onClick={() => setActiveDay(dk)} style={{ background:activeDay===dk?"#0a0a0a":"#f5f5f5", color:activeDay===dk?"#fff":"#888", border:`1.5px solid ${activeDay===dk?"#0a0a0a":"#e8e8e8"}`, borderRadius:8, padding:"5px 12px", fontSize:11, fontFamily:"inherit", fontWeight:activeDay===dk?700:500, cursor:"pointer", whiteSpace:"nowrap" }}>{dk}</button>
        ))}
      </div>

      <div data-typing-scroll style={{ flex:1, minHeight:0, overflowY:"auto", padding:"14px 14px 16px", background:"#f5f5f5" }}>
        {!curDay ? (
          <div style={{ textAlign:"center", padding:"60px 20px", color:"#bbb" }}>
            <div style={{ fontSize:13 }}>Loading workout...</div>
          </div>
        ) : <>
        <div style={{ marginBottom:16 }}>
          <div style={{ display:"flex", alignItems:"center", gap:8, marginBottom:2 }}>
            <div style={{ fontSize:10, color:"#bbb", letterSpacing:"0.08em", textTransform:"uppercase" }}>{curDay.subtitle}</div>
            {curDay.goal && (
              <span style={{ fontSize:9, fontWeight:800, padding:"2px 6px", borderRadius:4, letterSpacing:"0.06em", textTransform:"uppercase",
                background:curDay.goal==="hypertrophy"?"#f0fdf4":"#eff6ff",
                color:curDay.goal==="hypertrophy"?"#15803d":"#1d4ed8",
                border:`1px solid ${curDay.goal==="hypertrophy"?"#bbf7d0":"#bfdbfe"}` }}>
                {curDay.goal === "hypertrophy" ? "Hypertrophy" : "Athletic"}
              </span>
            )}
          </div>
          <div style={{ fontSize:22, fontWeight:900, color:"#0a0a0a", letterSpacing:"-0.03em" }}>{curDay.label}</div>
          <div style={{ display:"flex", gap:12, marginTop:5, flexWrap:"wrap" }}>
            {lastSession && <div style={{ fontSize:11, color:"#bbb" }}>Last: <span style={{ color:"#888", fontWeight:600 }}>{fmtDate(lastSession.date)}</span></div>}
            <div style={{ fontSize:11, color:"#bbb" }}>Today: <span style={{ color:"#888", fontWeight:600 }}>{TODAYFMT()}</span></div>
          </div>
          {autoLoggedMsg && <div style={{ fontSize:11, color:"#16a34a", fontWeight:700, marginTop:6, padding:"6px 10px", background:"#f0fdf4", border:"1px solid #bbf7d0", borderRadius:8 }}>{autoLoggedMsg}</div>}
          {saveError && <div onClick={() => setSaveError(null)} style={{ fontSize:11, color:"#b91c1c", fontWeight:700, marginTop:6, padding:"8px 10px", background:"#fef2f2", border:"1px solid #fecaca", borderRadius:8, cursor:"pointer", lineHeight:1.45 }}>{saveError}</div>}
          {lastSession && !editingSession && !loading && (
            <button onClick={handleEditLastSession} style={{ display:"block", background:"none", border:"none", color:"#2563eb", fontSize:11, fontWeight:700, cursor:"pointer", padding:0, marginTop:8 }}>
              ✏️ Edit last logged session
            </button>
          )}
          {editingSession && (
            <div style={{ background:"#eff6ff", border:"1px solid #bfdbfe", borderRadius:8, padding:"9px 12px", marginTop:8, display:"flex", alignItems:"center", justifyContent:"space-between", gap:10 }}>
              <span style={{ fontSize:11, color:"#1d4ed8", fontWeight:700 }}>Editing your last logged session — this will update it in place, not create a new one</span>
              <button onClick={handleCancelEdit} style={{ background:"none", border:"none", color:"#1d4ed8", fontSize:11, fontWeight:800, cursor:"pointer", flexShrink:0 }}>Cancel</button>
            </div>
          )}
        </div>

        {!loading && currentPhase && (
          <div style={{ background:currentPhase.phase === "deload" ? "#f5f3ff" : "#fff", border:`1px solid ${currentPhase.phase === "deload" ? "#ddd6fe" : "#e8e8e8"}`, borderRadius:10, padding:"8px 12px", marginBottom:10 }}>
            <div style={{ fontSize:12, fontWeight:800, color:currentPhase.phase === "deload" ? "#5b21b6" : "#0a0a0a" }}>{phaseLine(currentPhase)}</div>
            {currentPhase.phase === "deload" && <div style={{ fontSize:10, color:"#7c3aed", marginTop:2 }}>Each exercise shows its deload weight and effort target.</div>}
          </div>
        )}

        {loading ? (
          <div style={{ textAlign:"center", color:"#bbb", padding:40, fontSize:13 }}>Loading...</div>
        ) : loadError ? (
          <div style={{ textAlign:"center", padding:"48px 20px" }}>
            <div style={{ fontSize:15, fontWeight:800, color:"#0a0a0a", marginBottom:6 }}>Couldn't load this workout</div>
            <div style={{ fontSize:13, color:"#888", marginBottom:18 }}>Check your connection and try again. Your saved history is safe — nothing was overwritten.</div>
            <button onClick={() => setLoadAttempt(a => a + 1)} style={{ background:"#0a0a0a", color:"#fff", border:"none", borderRadius:8, padding:"10px 22px", fontSize:13, fontWeight:700, cursor:"pointer", fontFamily:"inherit", marginRight:8 }}>Retry</button>
            <button onClick={onBack} style={{ background:"#f5f5f5", color:"#0a0a0a", border:"1.5px solid #e8e8e8", borderRadius:8, padding:"10px 22px", fontSize:13, fontWeight:700, cursor:"pointer", fontFamily:"inherit" }}>← Back</button>
          </div>
        ) : <>{displayExercises.map(ex => (
          <ExerciseLogRow key={ex.id} ex={ex}
            elRef={el => { cardRefs.current[ex.id] = el; }}
            onGripStart={id => setDragId(id)}
            isDragging={dragId === ex.id}
            dayLabel={curDay?.label || activeDay}
            subStreak={editingSession ? null : getSubStreak(ex)}
            onMakeSubPermanent={!editingSession && !ex.isSuperset && !extraExercises.some(e => e.id === ex.id) ? (id, name) => makeSubPermanent(ex, id, name) : null}
            entry={current[ex.id] || null}
            prevEntry={getPrev(ex.exerciseId)}
            subPrevEntry={getPrev(current[ex.id]?.subExerciseId)}
            subSuggestions={getSubSuggestions(ex.exerciseId)}
            savedBW={getSavedBW(ex.exerciseId)}
            subSavedBW={getSavedBW(current[ex.id]?.subExerciseId)}
            progress={progressById[ex.exerciseId] || null}
            phase={currentPhase}
            onChange={val => handleChange(ex.id, val)}
            sessions={sessions}
            hideEstimates={editingSession}
            effortScale={effortScale}
            findExerciseCandidates={findExerciseCandidates}
            onSaveExercise={onSaveExercise}
            classifyNewExercise={classifyNewExercise}
            exerciseNameOptions={exerciseNameOptions}
            onViewAnalysis={() => setAnalysisEx(ex)}
            isAdHoc={extraExercises.some(e => e.id === ex.id)}
            onRemove={() => handleRemoveExtra(ex.id)}
          />
        ))}

        <button onClick={() => setShowAddModal(true)} style={{ width:"100%", padding:12, background:"#fff", border:"1.5px dashed #d1d5db", borderRadius:12, color:"#888", fontFamily:"inherit", fontSize:12, fontWeight:700, cursor:"pointer", marginBottom:8 }}>
          + Add exercise
        </button>
        </>}

        {!loading && curDay.cardio && (
          <div style={{ background:"#f0fdf4", border:"1px solid #bbf7d0", borderRadius:10, padding:"10px 14px", fontSize:13, color:"#15803d", fontWeight:600, marginBottom:8 }}>
            🏃 Cardio — {curDay.cardio}
          </div>
        )}
        </>}
      </div>

      <div style={{ padding:"12px 14px 16px", background:"#fff", borderTop:"1px solid #e8e8e8", flexShrink:0 }}>
        <RestTimer />
        <button onClick={() => setConfirmLog(true)} disabled={saving || loading || loadError || !curDay} style={{ width:"100%", padding:14, background:saved?"#16a34a":(loading||loadError||!curDay)?"#d1d5db":"#0a0a0a", color:"#fff", border:"none", borderRadius:12, fontSize:13, fontWeight:800, fontFamily:"inherit", cursor:saving?"wait":(loading||loadError||!curDay)?"not-allowed":"pointer", letterSpacing:"0.06em" }}>
          {saving ? "SAVING..." : saved ? "✓ SESSION SAVED" : loading ? "LOADING..." : editingSession ? "SAVE CHANGES" : "LOG SESSION"}
        </button>
      </div>

      {confirmLog && rateStep && (
        <div onClick={() => { setRateStep(false); setConfirmLog(false); }} style={{ position:"fixed", inset:0, background:"rgba(0,0,0,0.5)", zIndex:201, display:"flex", alignItems:"flex-end" }}>
          <div onClick={e=>e.stopPropagation()} style={{ width:"100%", background:"#fff", borderRadius:"18px 18px 0 0", padding:"24px 20px 40px", fontFamily:"Barlow,sans-serif" }}>
            <div style={{ fontSize:17, fontWeight:900, color:"#0a0a0a", marginBottom:4 }}>How was this workout?</div>
            <div style={{ fontSize:12, color:"#888", marginBottom:16 }}>1 is your toughest, 5 your best. Optional — skipping never counts against you.</div>
            <div style={{ display:"grid", gridTemplateColumns:"repeat(5, 1fr)", gap:6, marginBottom:14 }}>
              {RATINGS.map(r => {
                const was = editingSession && lastSession?.rating === r.value;
                return (
                  <button key={r.value} onClick={() => (editingSession ? handleSaveEditedSession : handleSave)(r.value)}
                    style={{ padding:"12px 0 10px", background:was ? "#0a0a0a" : "#f5f5f5", color:was ? "#fff" : "#0a0a0a", border:"1.5px solid #e8e8e8", borderRadius:12, fontFamily:"inherit", cursor:"pointer" }}>
                    <div style={{ fontSize:20, fontWeight:900 }}>{r.value}</div>
                    <div style={{ fontSize:10, fontWeight:700, color:was ? "#ddd" : "#888", marginTop:2 }}>{r.label}</div>
                  </button>
                );
              })}
            </div>
            <button onClick={() => (editingSession ? handleSaveEditedSession : handleSave)(editingSession ? (lastSession?.rating || null) : null)} style={{ width:"100%", padding:13, background:"none", border:"1.5px solid #e8e8e8", borderRadius:12, fontFamily:"inherit", fontSize:14, fontWeight:700, color:"#888", cursor:"pointer" }}>
              {editingSession && lastSession?.rating ? "Keep my rating" : "Skip"}
            </button>
          </div>
        </div>
      )}

      {confirmLog && !rateStep && (
        <div onClick={() => setConfirmLog(false)} style={{ position:"fixed", inset:0, background:"rgba(0,0,0,0.5)", zIndex:200, display:"flex", alignItems:"flex-end" }}>
          <div onClick={e=>e.stopPropagation()} style={{ width:"100%", background:"#fff", borderRadius:"18px 18px 0 0", padding:"24px 20px 40px", fontFamily:"Barlow,sans-serif" }}>
            <div style={{ fontSize:17, fontWeight:900, color:"#0a0a0a", marginBottom:6 }}>{editingSession ? "Save changes?" : "Log this session?"}</div>
            <div style={{ fontSize:12, color:"#888", marginBottom:20, lineHeight:1.5 }}>
              {editingSession
                ? <>This updates your last logged session for <strong>{curDay?.label}</strong> in place — no new session is created.</>
                : <>This finalizes today's numbers for <strong>{curDay?.label}</strong> and clears your in-progress draft. Once logged, it becomes read-only history.</>
              }
            </div>
            {!editingSession && !hasLoggedData && !pendingAppend.current && (
              <div style={{ fontSize:12, color:"#b45309", fontWeight:700, marginBottom:12 }}>Nothing's entered yet — log at least one set first.</div>
            )}
            <button onClick={() => setRateStep(true)} disabled={!editingSession && !hasLoggedData && !pendingAppend.current} style={{ width:"100%", padding:13, background:(!editingSession && !hasLoggedData && !pendingAppend.current)?"#d1d5db":"#0a0a0a", color:"#fff", border:"none", borderRadius:12, fontFamily:"inherit", fontSize:14, fontWeight:800, cursor:"pointer", marginBottom:10 }}>
              {editingSession ? "Save changes" : "Log session"}
            </button>
            <button onClick={() => setConfirmLog(false)} style={{ width:"100%", padding:13, background:"none", border:"1.5px solid #e8e8e8", borderRadius:12, fontFamily:"inherit", fontSize:14, fontWeight:700, color:"#888", cursor:"pointer" }}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {showAddModal && (
        <AddModal
          onAdd={handleAddExerciseBuilt}
          onClose={() => setShowAddModal(false)}
          findExerciseCandidates={findExerciseCandidates}
          onSaveExercise={onSaveExercise}
          classifyNewExercise={classifyNewExercise}
          exerciseNameOptions={exerciseNameOptions}
          defaultEffortScale={effortScale}
        />
      )}

      {pendingMove && (
        <div onClick={keepMoveForSession} style={{ position:"fixed", inset:0, background:"rgba(0,0,0,0.5)", zIndex:200, display:"flex", alignItems:"flex-end" }}>
          <div onClick={e=>e.stopPropagation()} style={{ width:"100%", background:"#fff", borderRadius:"18px 18px 0 0", padding:"24px 20px 40px", fontFamily:"Barlow,sans-serif" }}>
            <div style={{ fontSize:17, fontWeight:900, color:"#0a0a0a", marginBottom:6 }}>Moved "{pendingMove.name}"</div>
            <div style={{ fontSize:12, color:"#888", marginBottom:20, lineHeight:1.5 }}>
              Keep this order just for this session, or save it to <strong>{curDay?.label}</strong> so it's in this order every time?
            </div>
            <button onClick={keepMoveForSession} style={{ width:"100%", padding:13, background:"#0a0a0a", color:"#fff", border:"none", borderRadius:12, fontFamily:"inherit", fontSize:14, fontWeight:800, cursor:"pointer", marginBottom:10 }}>
              Just for this session
            </button>
            <button onClick={keepMovePermanent} style={{ width:"100%", padding:13, background:"#eff6ff", border:"1.5px solid #bfdbfe", borderRadius:12, fontFamily:"inherit", fontSize:14, fontWeight:800, color:"#1d4ed8", cursor:"pointer", marginBottom:10 }}>
              Make it permanent
            </button>
            <button onClick={undoMove} style={{ width:"100%", padding:13, background:"none", border:"1.5px solid #e8e8e8", borderRadius:12, fontFamily:"inherit", fontSize:14, fontWeight:700, color:"#888", cursor:"pointer" }}>
              Undo move
            </button>
          </div>
        </div>
      )}

      {pendingNewExercise && (
        <div onClick={() => setPendingNewExercise(null)} style={{ position:"fixed", inset:0, background:"rgba(0,0,0,0.5)", zIndex:200, display:"flex", alignItems:"flex-end" }}>
          <div onClick={e=>e.stopPropagation()} style={{ width:"100%", background:"#fff", borderRadius:"18px 18px 0 0", padding:"24px 20px 40px", fontFamily:"Barlow,sans-serif" }}>
            <div style={{ fontSize:17, fontWeight:900, color:"#0a0a0a", marginBottom:6 }}>Add "{pendingNewExercise.name}"</div>
            <div style={{ fontSize:12, color:"#888", marginBottom:20, lineHeight:1.5 }}>
              Just log it for today, or add it to <strong>{curDay?.label}</strong> permanently so it shows up every time going forward?
            </div>
            <button onClick={confirmAddToday} style={{ width:"100%", padding:13, background:"#0a0a0a", color:"#fff", border:"none", borderRadius:12, fontFamily:"inherit", fontSize:14, fontWeight:800, cursor:"pointer", marginBottom:10 }}>
              Just for today
            </button>
            <button onClick={confirmAddPermanent} style={{ width:"100%", padding:13, background:"#eff6ff", border:"1.5px solid #bfdbfe", borderRadius:12, fontFamily:"inherit", fontSize:14, fontWeight:800, color:"#1d4ed8", cursor:"pointer", marginBottom:10 }}>
              Add to {curDay?.label} permanently
            </button>
            <button onClick={() => setPendingNewExercise(null)} style={{ width:"100%", padding:13, background:"none", border:"1.5px solid #e8e8e8", borderRadius:12, fontFamily:"inherit", fontSize:14, fontWeight:700, color:"#888", cursor:"pointer" }}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
