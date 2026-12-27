// Progression tracking — see docs/progression-spec.md.
//
// Pure functions over an exercise's logged history. Nothing here writes or
// changes stored data: every logged set stays in history, and cleaning rules
// only decide what feeds the score. No imports, so the read-only check script
// (scripts/check-progress.mjs) can run this exact file against real data.

// ── Tunable constants ────────────────────────────────────────────────────────
export const STATUS_BAND = 0.025;       // ±2.5% vs the median → Stronger / Down
export const MIN_SESSIONS = 3;          // previous sessions needed before a status shows
export const STATUS_LOOKBACK = 3;       // median of this many previous sessions
export const BW_STATUS_REPS = 1;        // bodyweight band: ±1 rep at the same level
export const DEFAULT_RIR_FALLBACK = 1;  // exercise has no ratings at all (matches calc1RM)
export const ZONE_EST_1RM_MAX = 8;      // effective reps ≤ 8 → "Est. 1RM"
export const ZONE_PERFORMANCE_MAX = 15; // 9–15 → "Performance"; 16+ → lower confidence
export const ROLLING_WINDOW = 3;        // trailing average on the chart
// Only rep-counted exercises get an Epley score or status. Distance, laps,
// time and height can't be scored correctly that way (Sled Push would read
// 50 yards as 50 reps), so they keep history and their measured value only.
export const SCORED_TRACKING_TYPES = ["reps"];
// Bodyweight exercises come in kinds (exercise.bodyweightMode, else guessed):
//  "full"    — moves your whole body: pull-ups, chin-ups, dips, muscle-ups,
//              handstand push-ups. Scored as body weight + added weight
//              (needs a body weight in Settings; without it, no status).
//  "partial" — moves part of it: push-ups, rows, pelican curls… Compared by
//              best reps at the same level AND the same added weight — no
//              guessed percentages. Levels (Standard/Easy/…) carry the
//              body position.
//  "none"    — a normal lift.
// Guess: full by name; otherwise "partial" when at least this share of the
// sets are bodyweight sets; otherwise "none".
export const BODYWEIGHT_SHARE = 0.2;
export const FULL_BODY_RE = /\b(pull[\s-]?ups?|chin[\s-]?ups?|muscle[\s-]?ups?|handstand push[\s-]?ups?|hspu|dips?|rope climbs?)\b/i;
const NOT_FULL_RE = /\b(machine|assisted|bench|band(ed)?|negatives?)\b/i;
export const isFullBodyName = name => FULL_BODY_RE.test(name || "") && !NOT_FULL_RE.test(name || "");
// A session you rated this low (1 Tough one, 2 Rough) explains itself: if it
// comes in low it reads "Low · rated", not Dip/Down, and it's left out of
// the baseline. Unrated sessions count normally.
export const EXPLAINED_MAX_RATING = 2;

// ── Training phases (optional; Settings → Training phases) ──────────────────
// phases: [{ phase: "cut"|"maintain"|"gain"|"deload", start: "M/D/YY",
//            weeks?: number, pct?: number (deload, % of working weight) }]
// A { phase: "none", start } entry ends whatever was running.
export const PHASES = [
  { key: "cut",      label: "Cut",      verb: "Cutting" },
  { key: "maintain", label: "Maintain", verb: "Maintaining" },
  { key: "gain",     label: "Gain",     verb: "Gaining" },
  { key: "deload",   label: "Deload",   verb: "Deload" },
];
export const phaseInfo = key => PHASES.find(p => p.key === key) || null;
export const CUT_EXPECTED_DROP = 0.05;   // cutting: a drop to −5% reads "expected"
export const MAINTAIN_BAND = 0.05;       // maintaining: within ±5% reads Holding
export const DELOAD_DEFAULT_PCT = 70;    // deload: % of normal working weight
export const DELOAD_DEFAULT_WEEKS = 1;
export const DELOAD_RIR = "3–4";         // deload effort guide
export const DELOAD_RPE = "6–7";
export const DELOAD_BW_REPS = 0.67;      // bodyweight deload: about a third fewer reps
export const RATE_MIN_SESSIONS = 3;      // sessions needed for a %/week rate
export const RATE_WINDOW_WEEKS = 6;      // rate window when no phase is running
export const FAST_DROP_WEEKLY = 0.01;    // overview highlights lifts falling faster than −1%/week
const DAY_MS = 864e5;

export const phaseEnd = p => (p?.weeks ? parseDate(p.start) + p.weeks * 7 * DAY_MS : null);

// The phase a moment falls in. A deload that has run its length hands back
// to the phase that was running before it; any other phase that has run
// its length simply ends (no phase).
export function phaseAt(phases, t) {
  const list = (phases || []).filter(p => parseDate(p.start) !== null).sort((a, b) => parseDate(a.start) - parseDate(b.start));
  let cur = null, before = null;
  list.forEach(p => {
    if (parseDate(p.start) > t) return;
    if (cur && cur.phase !== "deload") before = cur;
    cur = p;
  });
  if (!cur || cur.phase === "none") return null; // "none" = phase ended early
  const end = phaseEnd(cur);
  if (end !== null && t >= end) {
    if (cur.phase === "deload" && before && (phaseEnd(before) === null || t < phaseEnd(before))) return before;
    return null;
  }
  return cur;
}

// %/week from a least-squares line through the points (value vs day),
// relative to their average. null with fewer than RATE_MIN_SESSIONS.
export function weeklyRate(pointsIn, valueOf) {
  const points = [...pointsIn].sort((a, b) => a.t - b.t);
  if (points.length < RATE_MIN_SESSIONS) return null;
  // All sessions on one day can't define a per-week rate.
  if (points[points.length - 1].t - points[0].t < DAY_MS) return null;
  const xs = points.map(p => p.t / DAY_MS), ys = points.map(valueOf);
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let sxx = 0, sxy = 0;
  xs.forEach((x, i) => { sxx += (x - mx) ** 2; sxy += (x - mx) * (ys[i] - my); });
  if (!(sxx > 0) || !(my > 0)) return null;
  return { pctPerWeek: (sxy / sxx) * 7 / my, n: points.length, from: points[0].date, to: points[points.length - 1].date };
}

const roundStep = (n, step) => Math.round(n / step) * step;

// ── Parsing ──────────────────────────────────────────────────────────────────
const num = v => {
  if (v === null || v === undefined || v === "") return null;
  const s = String(v).trim();
  return /^\d+(\.\d+)?$/.test(s) ? parseFloat(s) : null;
};

// Reps typed as text: "5+5" (rest-pause / cluster) counts as the total.
// Anything else non-numeric ("10-9-8", "40yards") isn't readable → null.
export const parseReps = v => {
  const n = num(v);
  if (n !== null) return n;
  const s = String(v ?? "").trim();
  if (/^\d+(\s*\+\s*\d+)+$/.test(s)) return s.split("+").reduce((a, x) => a + parseInt(x, 10), 0);
  return null;
};

export const parseDate = str => {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(String(str || "").trim());
  if (!m) return null;
  const year = m[3].length === 2 ? 2000 + parseInt(m[3], 10) : parseInt(m[3], 10);
  const dt = new Date(year, parseInt(m[1], 10) - 1, parseInt(m[2], 10));
  if (dt.getMonth() !== parseInt(m[1], 10) - 1 || dt.getDate() !== parseInt(m[2], 10)) return null;
  return dt.getTime();
};

// RPE converts to RIR (RPE 10 = 0 RIR), so there's one calculation.
export const loggedRIR = s => {
  const rir = num(s?.rir);
  if (rir !== null) return Math.min(10, Math.max(0, rir));
  const rpe = num(s?.rpe);
  if (rpe !== null) return Math.min(10, Math.max(0, 10 - rpe));
  return null;
};

const norm = s => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");

// ── Scoring ──────────────────────────────────────────────────────────────────
export const epley = (weight, reps, rir) => weight * (1 + (reps + rir) / 30);

export const zoneOf = effReps =>
  effReps <= ZONE_EST_1RM_MAX ? "est1rm" : effReps <= ZONE_PERFORMANCE_MAX ? "performance" : "lowconf";
export const ZONE_LABELS = {
  est1rm: "Est. 1RM",
  performance: "Performance",
  lowconf: "Performance (lower confidence)",
};

// The rep count for a set. Exercise type isn't trusted (some are set wrong):
// reps/laps use perf; distance/height use the reps column when filled.
const repCountOf = (s, trackingType) =>
  (trackingType === "distance" || trackingType === "height") && parseReps(s.reps) !== null
    ? parseReps(s.reps)
    : parseReps(s.perf);

// A substitution logged under the original exercise holds another
// exercise's numbers — kept in history, left out of this one's series.
export const isForeignSub = (entry, exerciseName) =>
  !!entry?.isSub && norm(entry.subName) !== norm(exerciseName);

// The exercise's own typical effort, used to fill in unrated sets.
export const medianRIR = (log, exerciseName) => {
  const vals = [];
  (log || []).forEach(e => {
    if (isForeignSub(e, exerciseName)) return;
    (e.sets || []).forEach(s => { const r = loggedRIR(s); if (r !== null) vals.push(r); });
  });
  return vals.length ? median(vals) : DEFAULT_RIR_FALLBACK;
};

export function median(xs) {
  const a = [...xs].sort((x, y) => x - y);
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

// Bodyweight comparisons are within the same level AND added weight.
export const levelKey = (level, added) => (added ? `${level || "unlabeled"}+${added}` : (level || "unlabeled"));

// Scores one set. kind: "weighted" | "bodyweight" | "skipped" (reps unreadable)
// | "empty" (nothing logged). Never mutates the set.
export const scoreSet = (s, { trackingType, fillRIR }) => {
  const weight = num(s.weight);
  const reps = repCountOf(s, trackingType);
  const hasAny = [s.weight, s.perf, s.reps].some(v => v !== null && v !== undefined && v !== "") || s.bw;
  if (!hasAny) return { kind: "empty" };
  const repsRaw = (trackingType === "distance" || trackingType === "height") && s.reps ? s.reps : s.perf;
  if (repsRaw === null || repsRaw === undefined || String(repsRaw).trim() === "") return { kind: "skipped", reason: "no reps logged", raw: s };
  if (reps === null || !(reps > 0)) return { kind: "skipped", reason: "reps not a number", raw: s };
  const logged = loggedRIR(s);
  const rir = logged !== null ? logged : fillRIR;
  const estimated = logged === null;
  // Bodyweight has no load, so RIR doesn't enter its tracking — nothing to estimate.
  if (s.bw) {
    const added = num(s.addedWeight) || 0;
    const level = s.level || "unlabeled";
    return { kind: "bodyweight", reps, rir: logged, estimated: false, level, variation: s.variation || null, added, key: levelKey(level, added) };
  }
  if (!(weight > 0)) return { kind: "skipped", reason: "no weight", raw: s };
  const effReps = reps + rir;
  return { kind: "weighted", weight, reps, rir, estimated, effReps, zone: zoneOf(effReps), score: epley(weight, reps, rir), isDropSet: !!s.isDropSet };
};

// ── Sessions & series ────────────────────────────────────────────────────────
// Everything progress-related for one catalog exercise ({ name, trackingType,
// log }). `extraRIRSource` lets today's unsaved sets reuse the same median.
// Body weight on a date: the latest entry on or before it, else the earliest
// one (so sessions before your first entry still get a sensible value).
// bodyweights: [{ date: "M/D/YY", lbs }]. Returns null when there are none.
export function bodyweightAt(bodyweights, t) {
  const list = (bodyweights || [])
    .map(b => ({ t: parseDate(b.date), lbs: num(b.lbs) }))
    .filter(b => b.t !== null && b.lbs > 0)
    .sort((a, b) => a.t - b.t);
  if (!list.length) return null;
  let pick = list[0];
  list.forEach(b => { if (b.t <= t) pick = b; });
  return pick.lbs;
}

// One set of an added-weight lift (pull-ups, dips…) scored as body + added
// weight. Bodyweight-only sets count the body alone.
const withBody = (x, bodyLbs, fillRIR) => {
  const added = x.kind === "weighted" ? x.weight : (x.added || 0);
  const rir = x.rir !== null && x.rir !== undefined ? x.rir : fillRIR;
  const estimated = x.kind === "weighted" ? x.estimated : x.rir === null || x.rir === undefined;
  const load = bodyLbs + added;
  const effReps = x.reps + rir;
  return { ...x, kind: "weighted", bodyLbs, added, weight: load, rir, estimated, effReps, zone: zoneOf(effReps), score: epley(load, x.reps, rir) };
};

// ── Workout context ─────────────────────────────────────────────────────────
// Where a lift sat in its workout, by muscle group: the 1st, 2nd, 3rd…
// exercise for that muscle group in that session. Comparisons use it, so a
// "2nd chest exercise" is only compared with other 2nd-chest sessions.
// New entries store { order, group, groupPos } when logged; older ones are
// worked out here from the other exercises logged in the same workout
// (same split, day and date), ordered by program position. Returns a copy
// of the catalog with groupPos filled in; stored values are never changed.
// groupOf(exercise) → its main muscle group; alsoOf(exercise) → other
// muscles it also works. A lift's position counts every earlier exercise
// that worked its main muscle, as main OR also-works (an incline press
// before a tricep extension makes it the 2nd exercise working triceps).
export function annotateGroupPositions(catalog, groupOf, alsoOf = () => []) {
  const byWorkout = new Map();
  (catalog || []).forEach(ex => (ex.log || []).forEach((le, i) => {
    if (!le.splitId || !le.dayKey || !le.date) return;
    const k = `${le.splitId}|${le.dayKey}|${le.date}`;
    if (!byWorkout.has(k)) byWorkout.set(k, []);
    const group = le.group || groupOf(ex);
    byWorkout.get(k).push({ exId: ex.id, i, order: le.order ?? le.exerciseIndex ?? 999, group, also: alsoOf(ex, group) || [] });
  }));
  const pos = new Map();
  byWorkout.forEach(list => {
    const worked = {}; // muscle → exercises so far that worked it
    list.sort((a, b) => a.order - b.order).forEach(m => {
      pos.set(`${m.exId}|${m.i}`, { group: m.group, groupPos: (worked[m.group] || 0) + 1 });
      [m.group, ...m.also].forEach(g => { worked[g] = (worked[g] || 0) + 1; });
    });
  });
  return (catalog || []).map(ex => ({
    ...ex,
    log: (ex.log || []).map((le, i) => {
      if (le.groupPos) return le;
      const p = pos.get(`${ex.id}|${i}`);
      return p ? { ...le, group: le.group || p.group, groupPos: p.groupPos } : le;
    }),
  }));
}

export const ordinal = n => `${n}${["th", "st", "nd", "rd"][(n % 100 > 10 && n % 100 < 14) ? 0 : Math.min(n % 10, 4) % 4] || "th"}`;
export const positionText = (groupPos, group) => groupPos && group ? `${ordinal(groupPos)} exercise working ${group.toLowerCase()}` : null;

export function analyzeExercise(exercise, { bodyweights, phases } = {}) {
  const name = exercise?.name || "";
  const trackingType = exercise?.trackingType || "reps";
  const log = exercise?.log || [];
  if (!SCORED_TRACKING_TYPES.includes(trackingType)) return unscoredExercise(name, trackingType, log);
  const fillRIR = medianRIR(log, name);
  const fillFromRatings = log.some(e => !isForeignSub(e, name) && (e.sets || []).some(s => loggedRIR(s) !== null));

  // Which kind of exercise this is (see BODYWEIGHT_SHARE).
  let bwN = 0, wN = 0;
  log.forEach(e => { if (!isForeignSub(e, name)) (e.sets || []).forEach(st => {
    const k = scoreSet(st, { trackingType, fillRIR }).kind;
    if (k === "bodyweight") bwN++; else if (k === "weighted") wN++;
  }); });
  const mode = exercise?.bodyweightMode;
  const bwType = ["full", "partial", "none"].includes(mode) ? mode
    : isFullBodyName(name) ? "full"
    : bwN > 0 && bwN / (bwN + wN) >= BODYWEIGHT_SHARE ? "partial" : "none";

  const byDate = new Map();
  const excludedSubs = [];
  log.forEach(entry => {
    if (isForeignSub(entry, name)) { excludedSubs.push({ date: entry.date, subName: entry.subName }); return; }
    const t = parseDate(entry.date);
    if (t === null) return;
    if (!byDate.has(entry.date)) byDate.set(entry.date, { date: entry.date, t, entries: 0, sets: [], notes: [], rating: null, groupPos: null, group: null, dayKey: null, splitId: null });
    const sess = byDate.get(entry.date);
    sess.entries++;
    // Workout context (first entry of the date wins).
    if (sess.groupPos === null && entry.groupPos) { sess.groupPos = entry.groupPos; sess.group = entry.group || null; }
    if (!sess.dayKey) { sess.dayKey = entry.dayKey || null; sess.splitId = entry.splitId || null; }
    // Session notes are only displayed (e.g. "form change for left elbow"),
    // never interpreted.
    // This exercise's own rating wins over the workout's; if one date has
    // two entries, the lower rating stands.
    const r = num(entry.rating) ?? num(entry.sessionRating);
    if (r !== null) sess.rating = sess.rating === null ? r : Math.min(sess.rating, r);
    const note = String(entry.note || "").trim();
    if (note && !sess.notes.includes(note)) sess.notes.push(note);
    (entry.sets || []).forEach((s, i) => {
      let sc = scoreSet(s, { trackingType, fillRIR });
      // Partial bodyweight lift logged with a weight (e.g. a vest push-up):
      // it's bodyweight + that added weight, at its level if one was picked.
      if (bwType === "partial" && sc.kind === "weighted") {
        const lvl = s.level || "unlabeled"; // level-chip sets keep their level
        sc = { kind: "bodyweight", reps: sc.reps, rir: loggedRIR(s), estimated: false, level: lvl, variation: s.variation || null, added: sc.weight, key: levelKey(lvl, sc.weight) };
      }
      if (sc.kind !== "empty") sess.sets.push({ ...sc, raw: s, setIndex: i });
    });
  });

  const sessions = [...byDate.values()].sort((a, b) => a.t - b.t).map(sess => {
    const weighted = sess.sets.filter(x => x.kind === "weighted");
    const bw = sess.sets.filter(x => x.kind === "bodyweight");
    const top = weighted.reduce((best, x) => (!best || x.score > best.score ? x : best), null);
    const levels = {};
    bw.forEach(x => {
      const cur = levels[x.key];
      if (!cur || x.reps > cur.reps) levels[x.key] = x;
    });
    const bwTop = bw.reduce((best, x) => (!best || x.reps > best.reps ? x : best), null);
    return {
      date: sess.date, t: sess.t, mergedEntries: sess.entries, notes: sess.notes, rating: sess.rating,
      phase: phaseAt(phases, sess.t)?.phase || null,
      groupPos: sess.groupPos, group: sess.group, dayKey: sess.dayKey, splitId: sess.splitId,
      top, score: top ? top.score : null,
      bwTop, bwLevels: levels,
      estimated: sess.sets.filter(x => x.estimated),
      skipped: sess.sets.filter(x => x.kind === "skipped"),
      sets: sess.sets,
    };
  });

  const weightedSeries = sessions.filter(s => s.top).map(s => ({ date: s.date, t: s.t, score: s.score, top: s.top, notes: s.notes, rating: s.rating, phase: s.phase, groupPos: s.groupPos, group: s.group, dayKey: s.dayKey, splitId: s.splitId }));
  addRolling(weightedSeries);
  const bodyweightSeries = sessions.filter(s => s.bwTop).map(s => ({ date: s.date, t: s.t, reps: s.bwTop.reps, top: s.bwTop, levels: s.bwLevels, notes: s.notes, rating: s.rating, phase: s.phase, groupPos: s.groupPos, group: s.group, dayKey: s.dayKey, splitId: s.splitId }));

  const bwBestByLevel = {};
  bodyweightSeries.forEach(s => Object.values(s.levels).forEach(x => {
    const cur = bwBestByLevel[x.key];
    if (!cur || x.reps > cur.reps) bwBestByLevel[x.key] = { ...x, date: s.date };
  }));

  // Whole-body lift with added weight but no body weight on file: the
  // added weight alone isn't comparable, so no status for those sets.
  const addedLoad = bwType === "full" && wN > 0;

  const latest = sessions[sessions.length - 1] || null;

  // Added-weight lift + a body weight on file: one series of body + added
  // weight across bodyweight and weighted sessions, with a normal status.
  const hasBody = bodyweightAt(bodyweights, Date.now()) !== null;
  if (bwType === "full" && hasBody) {
    const combinedSeries = sessions.map(sess => {
      const bodyLbs = bodyweightAt(bodyweights, sess.t);
      const cands = sess.sets.filter(x => x.kind === "weighted" || x.kind === "bodyweight").map(x => withBody(x, bodyLbs, fillRIR));
      const top = cands.reduce((b, x) => (!b || x.score > b.score ? x : b), null);
      return top && { date: sess.date, t: sess.t, score: top.score, top, notes: sess.notes, rating: sess.rating, phase: sess.phase, groupPos: sess.groupPos, group: sess.group, dayKey: sess.dayKey, splitId: sess.splitId };
    }).filter(Boolean);
    addRolling(combinedSeries);
    return withPhase({
      name, bwType, fillRIR, fillFromRatings, addedLoad, combinedBodyweight: true, currentBodyLbs: bodyweightAt(bodyweights, Date.now()),
      sessions, weightedSeries: combinedSeries, bodyweightSeries: [], bwBestByLevel, excludedSubs, status: weightedStatus(combinedSeries),
    }, phases);
  }

  const status = latest?.top ? (addedLoad ? null : weightedStatus(weightedSeries))
    : latest?.bwTop ? bodyweightStatus(bodyweightSeries)
    : null;

  return withPhase({ name, bwType, fillRIR, fillFromRatings, addedLoad, sessions, weightedSeries, bodyweightSeries, bwBestByLevel, excludedSubs, status }, phases);
}

// Reads the status in light of the phase the latest session was in, and adds
// the rate (%/week): over the running phase, else the last RATE_WINDOW_WEEKS.
function withPhase(a, phases) {
  const st = a.status;
  if (st && st.latestPoint && st.dir !== "building") {
    const ph = st.latestPoint.phase;
    const change = st.kind === "weighted" ? st.pct : (st.base > 0 ? st.diff / st.base : 0);
    if (ph === "cut" && (st.dir === "dip" || st.dir === "down") && change >= -CUT_EXPECTED_DROP) a.status = { ...st, dir: "expected", phaseNote: "cutting" };
    else if (ph === "maintain" && ["up", "dip", "down"].includes(st.dir) && Math.abs(change) <= MAINTAIN_BAND) a.status = { ...st, dir: "hold", phaseNote: "maintaining" };
  }
  const now = Date.now();
  const running = phaseAt(phases, now);
  const since = running && running.phase !== "deload" ? parseDate(running.start) : now - RATE_WINDOW_WEEKS * 7 * DAY_MS;
  const useW = a.weightedSeries.length > 0;
  let pts = useW ? a.weightedSeries : a.bodyweightSeries;
  let valueOf = p => p.score;
  if (!useW && pts.length) {
    const key = pts[pts.length - 1].top.key;
    pts = pts.filter(p => p.levels[key]);
    valueOf = p => p.levels[key].reps;
  }
  pts = pts.filter(p => p.t >= since && !isExplained(p));
  a.rate = weeklyRate(pts, valueOf);
  // Done on more than one day of the current split (recent sessions only).
  const last = a.sessions[a.sessions.length - 1];
  if (last?.splitId) {
    const recent = a.sessions.filter(x => x.splitId === last.splitId && x.t >= now - 8 * 7 * DAY_MS);
    const days = [...new Set(recent.map(x => x.dayKey).filter(Boolean))];
    a.days = days.length > 1 ? days : null;
  }
  if (a.rate) a.rate.during = running && running.phase !== "deload" ? running.phase : null;
  return a;
}

// Deload numbers for an exercise: pct (e.g. 70) of the last normal
// (non-deload) top set. Bodyweight-only lifts: same level, ~a third fewer reps.
export function deloadTarget(a, pct) {
  if (!a || a.unscored) return null;
  const f = (pct || DELOAD_DEFAULT_PCT) / 100;
  const lastW = [...a.weightedSeries].reverse().find(p => p.phase !== "deload");
  if (lastW) {
    const top = lastW.top;
    if (top.bodyLbs) {
      const added = roundStep(top.weight * f - top.bodyLbs, 2.5);
      if (added > 0) return { weight: added, added: true, reps: top.reps, from: lastW.date };
      return { bodyweight: true, reps: Math.max(1, Math.round(top.reps * DELOAD_BW_REPS)), from: lastW.date };
    }
    const w = roundStep(top.weight * f, 2.5);
    return w > 0 ? { weight: w, reps: top.reps, from: lastW.date } : null;
  }
  const lastB = [...a.bodyweightSeries].reverse().find(p => p.phase !== "deload");
  if (lastB) return { bodyweight: true, level: lastB.top.level, reps: Math.max(1, Math.round(lastB.top.reps * DELOAD_BW_REPS)), from: lastB.date };
  return null;
}

// Overview of one phase across exercises: start → end, change, %/week,
// and lifts falling faster than FAST_DROP_WEEKLY. analyses: [{ name, a }].
export function phaseOverview(analyses, phase) {
  const start = parseDate(phase.start);
  const end = phase.endT ?? phaseEnd(phase) ?? Infinity; // endT: cut short by the next phase
  const inside = p => p.t >= start && p.t < end;
  const rows = [];
  const ratings = new Map();
  analyses.forEach(({ name, a }) => {
    if (!a || a.unscored) return;
    // Added weight alone isn't comparable (no body weight saved): skip.
    if (a.addedLoad && !a.combinedBodyweight) return;
    a.sessions.filter(inside).forEach(sess => { if (sess.rating) ratings.set(sess.date, Math.min(ratings.get(sess.date) ?? 9, sess.rating)); });
    const useW = a.weightedSeries.length > 0;
    let pts = (useW ? a.weightedSeries : a.bodyweightSeries).filter(inside);
    let valueOf = p => p.score;
    if (!useW && pts.length) { const key = pts[pts.length - 1].top.key; pts = pts.filter(p => p.levels[key]); valueOf = p => p.levels[key].reps; }
    if (phase.phase !== "deload") pts = pts.filter(p => !isExplained(p));
    if (pts.length < 2) return;
    const first = valueOf(pts[0]), last = valueOf(pts[pts.length - 1]);
    const rate = weeklyRate(pts, valueOf);
    rows.push({ name, sessions: pts.length, first, last, change: first > 0 ? last / first - 1 : null, rate: rate?.pctPerWeek ?? null,
      fast: rate ? rate.pctPerWeek < -FAST_DROP_WEEKLY : false, unit: useW ? "score" : "reps" });
  });
  rows.sort((x, y) => (x.change ?? 0) - (y.change ?? 0));
  const rs = [...ratings.values()];
  return { rows, workouts: new Set(analyses.flatMap(({ a }) => (a?.sessions || []).filter(inside).map(s => s.date))).size,
    avgRating: rs.length ? rs.reduce((x, y) => x + y, 0) / rs.length : null };
}

// Non-rep types: no score, no status — just the best measured value per
// session (numbers only; "40yards" is left in history unread).
function unscoredExercise(name, trackingType, log) {
  const byDate = new Map();
  const excludedSubs = [];
  log.forEach(entry => {
    if (isForeignSub(entry, name)) { excludedSubs.push({ date: entry.date, subName: entry.subName }); return; }
    const t = parseDate(entry.date);
    if (t === null) return;
    const cur = byDate.get(entry.date) || { date: entry.date, t, best: null, unread: [] };
    (entry.sets || []).forEach(st => {
      const v = num(st.perf);
      if (v !== null) { if (cur.best === null || v > cur.best) cur.best = v; }
      else if (st.perf !== null && st.perf !== undefined && String(st.perf).trim() !== "") cur.unread.push(st.perf);
    });
    byDate.set(entry.date, cur);
  });
  const measureSeries = [...byDate.values()].sort((a, b) => a.t - b.t);
  return {
    name, unscored: true, trackingType, fillRIR: null, fillFromRatings: false,
    sessions: measureSeries.map(m => ({ date: m.date, t: m.t, mergedEntries: 1, top: null, score: null, bwTop: null, bwLevels: {}, estimated: [], skipped: [], sets: [] })),
    measureSeries, weightedSeries: [], bodyweightSeries: [], bwBestByLevel: {}, excludedSubs, status: null,
  };
}

function addRolling(series) {
  series.forEach((p, i) => {
    const w = series.slice(Math.max(0, i - ROLLING_WINDOW + 1), i + 1);
    p.rolling = w.reduce((a, x) => a + x.score, 0) / w.length;
  });
}

// Status from session points (oldest first). Sessions you rated 1–2 are
// explained, not judged: left out of the baseline, can't confirm a Down,
// and a low latest one reads "explained" instead of Dip/Down.
const isExplained = p => (p.rating !== null && p.rating !== undefined && p.rating <= EXPLAINED_MAX_RATING) || p.phase === "deload";
function statusFrom(points, valueOf, band, ratio) {
  if (!points.length) return null;
  const latest = points[points.length - 1];
  const anyClean = points.slice(0, -1).filter(p => !isExplained(p));
  if (anyClean.length < MIN_SESSIONS) return null;
  // Compare only with sessions at the same muscle-group position (1st chest
  // vs 1st chest). Not enough of those yet → building a baseline.
  const samePos = p => !latest.groupPos || !p.groupPos || p.groupPos === latest.groupPos;
  const clean = anyClean.filter(samePos);
  if (clean.length < MIN_SESSIONS) return { dir: "building", count: clean.length, change: 0, base: null, latest, baseline: clean, confirmedBy: null };
  const change = (p, base) => (ratio ? valueOf(p) / base - 1 : valueOf(p) - base);
  const baseline = clean.slice(-STATUS_LOOKBACK);
  const base = median(baseline.map(valueOf));
  if (ratio && !(base > 0)) return null;
  const c = change(latest, base);
  let dir = c > band ? "up" : c < -band ? (isExplained(latest) ? "explained" : "dip") : "hold";
  let confirmedBy = null;
  if (dir === "dip") {
    // The session before must also have been low against its own previous 3.
    const prev = clean[clean.length - 1];
    const prevBase = clean.slice(0, -1).slice(-STATUS_LOOKBACK);
    if (prevBase.length === STATUS_LOOKBACK) {
      const pb = median(prevBase.map(valueOf));
      if ((!ratio || pb > 0) && change(prev, pb) < -band) { dir = "down"; confirmedBy = prev; }
    }
  }
  return { dir, change: c, base, latest, baseline, confirmedBy };
}

// What the comparison is based on: the latest session's muscle-group
// position, how many matching sessions exist (for "building"), and whether
// the sessions compared with were in a different phase.
function contextOf(r) {
  const pos = positionText(r.latest.groupPos, r.latest.group);
  const otherPhases = [...new Set(r.baseline.map(p => p.phase).filter(ph => ph && ph !== r.latest.phase))];
  return { position: pos, buildingCount: r.dir === "building" ? r.count : null, baselinePhases: otherPhases, latestPhase: r.latest.phase || null };
}

// Latest completed session vs the median of the previous STATUS_LOOKBACK.
export function weightedStatus(series) {
  const r = statusFrom(series, p => p.score, STATUS_BAND, true);
  if (!r) return null;
  // The exact sessions behind the status, for the "show me the numbers" view.
  const point = p => ({ date: p.date, value: p.score, set: p.top, notes: p.notes || [], rating: p.rating ?? null, phase: p.phase || null, groupPos: p.groupPos || null, group: p.group || null, dayKey: p.dayKey || null });
  return {
    ...contextOf(r), kind: "weighted", dir: r.dir, pct: r.change, latest: r.latest.score, base: r.base, date: r.latest.date,
    latestPoint: point(r.latest), basePoints: r.baseline.map(point),
    confirmedBy: r.confirmedBy ? point(r.confirmedBy) : null,
  };
}

// Bodyweight: best reps at the latest session's level vs the median of the
// previous sessions at that same level. No load, so the band is in reps
// (a hair under BW_STATUS_REPS so whole reps make "±1 rep" count).
export function bodyweightStatus(series) {
  const latest = series[series.length - 1];
  if (!latest) return null;
  const level = latest.top.key; // level + added weight
  const atLevel = series.filter(s => s.levels[level]);
  const r = statusFrom(atLevel, s => s.levels[level].reps, BW_STATUS_REPS - 1e-9, false);
  if (!r) return null;
  const point = s => ({ date: s.date, value: s.levels[level].reps, set: s.levels[level], notes: s.notes || [], rating: s.rating ?? null, phase: s.phase || null, groupPos: s.groupPos || null, group: s.group || null, dayKey: s.dayKey || null });
  return {
    ...contextOf(r), kind: "bodyweight", dir: r.dir, diff: r.change, level, latest: r.latest.levels[level].reps, base: r.base, date: r.latest.date,
    latestPoint: point(r.latest), basePoints: r.baseline.map(point),
    confirmedBy: r.confirmedBy ? point(r.confirmedBy) : null,
  };
}

// Today's (unsaved) best weighted score, with unrated sets filled from the
// exercise's own median — for the live PR tag.
// bodyLbs: set for an added-weight lift with a body weight on file, so
// today's sets score as body + added weight, matching its series.
export function bestScoreOf(sets, { trackingType, fillRIR, bodyLbs = null }) {
  let best = null;
  (sets || []).forEach(s => {
    let sc = scoreSet(s, { trackingType, fillRIR });
    if (bodyLbs && (sc.kind === "weighted" || sc.kind === "bodyweight")) sc = withBody(sc, bodyLbs, fillRIR);
    if (sc.kind === "weighted" && (!best || sc.score > best.score)) best = sc;
  });
  return best;
}

// "BW 185 + 45lbs × 10" for body + added weight sets, else "135lbs × 10".
export const loadText = set => set.bodyLbs
  ? `BW ${set.bodyLbs}${set.added ? ` + ${set.added}` : ""}lbs × ${set.reps}`
  : `${set.weight}lbs × ${set.reps}`;

// Short text for a status, shared by the card and Performance Analysis.
export const statusText = s => {
  if (!s) return null;
  if (s.dir === "building") return `Building baseline ${s.buildingCount}/${MIN_SESSIONS}`;
  const word = { up: "Stronger", hold: "Holding", dip: "Dip", down: "Down", expected: "Expected while cutting",
    explained: s.latestPoint?.phase === "deload" && !(s.latestPoint?.rating <= EXPLAINED_MAX_RATING) ? "Deload" : `Low · rated ${s.latestPoint?.rating}/5` }[s.dir];
  const arrow = { up: "↑", hold: "→", dip: "↘", down: "↓", explained: "↘", expected: "↘" }[s.dir];
  if (s.kind === "weighted") {
    const p = Math.round(s.pct * 1000) / 10;
    return `${arrow} ${word}${s.dir === "hold" ? "" : ` ${p > 0 ? "+" : ""}${p}%`}`;
  }
  const d = Math.round(s.diff * 10) / 10;
  return `${arrow} ${word}${s.dir === "hold" ? "" : ` ${d > 0 ? "+" : ""}${d} rep${Math.abs(d) === 1 ? "" : "s"}`}`;
};
export const STATUS_COLORS = {
  up:   { color: "#15803d", bg: "#dcfce7" },
  hold: { color: "#555555", bg: "#f1f1ef" },
  dip:  { color: "#6b6b66", bg: "#f1f1ef" },   // muted: one low session, not a trend
  explained: { color: "#6b6b66", bg: "#f1f1ef" }, // low, but you rated it a rough one (or a deload)
  expected:  { color: "#6b6b66", bg: "#f1f1ef" }, // a small drop while cutting
  building:  { color: "#6b6b66", bg: "#f1f1ef" }, // new position/split: not enough matching sessions yet
  down: { color: "#b91c1c", bg: "#fee2e2" },
};
