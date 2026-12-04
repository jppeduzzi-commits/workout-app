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
  const m = /^(\d+)\/(\d+)\/(\d+)$/.exec(str || "");
  if (!m) return null;
  return new Date(2000 + parseInt(m[3], 10), parseInt(m[1], 10) - 1, parseInt(m[2], 10)).getTime();
};

// RPE converts to RIR (RPE 10 = 0 RIR), so there's one calculation.
export const loggedRIR = s => {
  const rir = num(s?.rir);
  if (rir !== null) return rir;
  const rpe = num(s?.rpe);
  if (rpe !== null) return Math.max(0, 10 - rpe);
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

export function analyzeExercise(exercise, { bodyweights } = {}) {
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
    if (!byDate.has(entry.date)) byDate.set(entry.date, { date: entry.date, t, entries: 0, sets: [], notes: [], rating: null });
    const sess = byDate.get(entry.date);
    sess.entries++;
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
      top, score: top ? top.score : null,
      bwTop, bwLevels: levels,
      estimated: sess.sets.filter(x => x.estimated),
      skipped: sess.sets.filter(x => x.kind === "skipped"),
      sets: sess.sets,
    };
  });

  const weightedSeries = sessions.filter(s => s.top).map(s => ({ date: s.date, t: s.t, score: s.score, top: s.top, notes: s.notes, rating: s.rating }));
  addRolling(weightedSeries);
  const bodyweightSeries = sessions.filter(s => s.bwTop).map(s => ({ date: s.date, t: s.t, reps: s.bwTop.reps, top: s.bwTop, levels: s.bwLevels, notes: s.notes, rating: s.rating }));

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
      return top && { date: sess.date, t: sess.t, score: top.score, top, notes: sess.notes, rating: sess.rating };
    }).filter(Boolean);
    addRolling(combinedSeries);
    return {
      name, bwType, fillRIR, fillFromRatings, addedLoad, combinedBodyweight: true, currentBodyLbs: bodyweightAt(bodyweights, Date.now()),
      sessions, weightedSeries: combinedSeries, bodyweightSeries: [], bwBestByLevel, excludedSubs, status: weightedStatus(combinedSeries),
    };
  }

  const status = latest?.top ? (addedLoad ? null : weightedStatus(weightedSeries))
    : latest?.bwTop ? bodyweightStatus(bodyweightSeries)
    : null;

  return { name, bwType, fillRIR, fillFromRatings, addedLoad, sessions, weightedSeries, bodyweightSeries, bwBestByLevel, excludedSubs, status };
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
const isExplained = p => p.rating !== null && p.rating !== undefined && p.rating <= EXPLAINED_MAX_RATING;
function statusFrom(points, valueOf, band, ratio) {
  if (!points.length) return null;
  const latest = points[points.length - 1];
  const clean = points.slice(0, -1).filter(p => !isExplained(p));
  if (clean.length < MIN_SESSIONS) return null;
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

// Latest completed session vs the median of the previous STATUS_LOOKBACK.
export function weightedStatus(series) {
  const r = statusFrom(series, p => p.score, STATUS_BAND, true);
  if (!r) return null;
  // The exact sessions behind the status, for the "show me the numbers" view.
  const point = p => ({ date: p.date, value: p.score, set: p.top, notes: p.notes || [], rating: p.rating ?? null });
  return {
    kind: "weighted", dir: r.dir, pct: r.change, latest: r.latest.score, base: r.base, date: r.latest.date,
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
  const point = s => ({ date: s.date, value: s.levels[level].reps, set: s.levels[level], notes: s.notes || [], rating: s.rating ?? null });
  return {
    kind: "bodyweight", dir: r.dir, diff: r.change, level, latest: r.latest.levels[level].reps, base: r.base, date: r.latest.date,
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
  const word = { up: "Stronger", hold: "Holding", dip: "Dip", down: "Down", explained: `Low · rated ${s.latestPoint?.rating}/5` }[s.dir];
  const arrow = { up: "↑", hold: "→", dip: "↘", down: "↓", explained: "↘" }[s.dir];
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
  explained: { color: "#6b6b66", bg: "#f1f1ef" }, // low, but you rated it a rough one
  down: { color: "#b91c1c", bg: "#fee2e2" },
};
