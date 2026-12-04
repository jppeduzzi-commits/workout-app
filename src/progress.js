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
    return { kind: "bodyweight", reps, rir: logged, estimated: false, level: s.level || "unlabeled", variation: s.variation || null };
  }
  if (!(weight > 0)) return { kind: "skipped", reason: "no weight", raw: s };
  const effReps = reps + rir;
  return { kind: "weighted", weight, reps, rir, estimated, effReps, zone: zoneOf(effReps), score: epley(weight, reps, rir), isDropSet: !!s.isDropSet };
};

// ── Sessions & series ────────────────────────────────────────────────────────
// Everything progress-related for one catalog exercise ({ name, trackingType,
// log }). `extraRIRSource` lets today's unsaved sets reuse the same median.
export function analyzeExercise(exercise) {
  const name = exercise?.name || "";
  const trackingType = exercise?.trackingType || "reps";
  const log = exercise?.log || [];
  const fillRIR = medianRIR(log, name);
  const fillFromRatings = log.some(e => !isForeignSub(e, name) && (e.sets || []).some(s => loggedRIR(s) !== null));

  const byDate = new Map();
  const excludedSubs = [];
  log.forEach(entry => {
    if (isForeignSub(entry, name)) { excludedSubs.push({ date: entry.date, subName: entry.subName }); return; }
    const t = parseDate(entry.date);
    if (t === null) return;
    if (!byDate.has(entry.date)) byDate.set(entry.date, { date: entry.date, t, entries: 0, sets: [] });
    const sess = byDate.get(entry.date);
    sess.entries++;
    (entry.sets || []).forEach((s, i) => {
      const sc = scoreSet(s, { trackingType, fillRIR });
      if (sc.kind !== "empty") sess.sets.push({ ...sc, raw: s, setIndex: i });
    });
  });

  const sessions = [...byDate.values()].sort((a, b) => a.t - b.t).map(sess => {
    const weighted = sess.sets.filter(x => x.kind === "weighted");
    const bw = sess.sets.filter(x => x.kind === "bodyweight");
    const top = weighted.reduce((best, x) => (!best || x.score > best.score ? x : best), null);
    const levels = {};
    bw.forEach(x => {
      const cur = levels[x.level];
      if (!cur || x.reps > cur.reps) levels[x.level] = x;
    });
    const bwTop = bw.reduce((best, x) => (!best || x.reps > best.reps ? x : best), null);
    return {
      date: sess.date, t: sess.t, mergedEntries: sess.entries,
      top, score: top ? top.score : null,
      bwTop, bwLevels: levels,
      estimated: sess.sets.filter(x => x.estimated),
      skipped: sess.sets.filter(x => x.kind === "skipped"),
      sets: sess.sets,
    };
  });

  const weightedSeries = sessions.filter(s => s.top).map(s => ({ date: s.date, t: s.t, score: s.score, top: s.top }));
  addRolling(weightedSeries);
  const bodyweightSeries = sessions.filter(s => s.bwTop).map(s => ({ date: s.date, t: s.t, reps: s.bwTop.reps, top: s.bwTop, levels: s.bwLevels }));

  const bwBestByLevel = {};
  bodyweightSeries.forEach(s => Object.values(s.levels).forEach(x => {
    const cur = bwBestByLevel[x.level];
    if (!cur || x.reps > cur.reps) bwBestByLevel[x.level] = { ...x, date: s.date };
  }));

  const latest = sessions[sessions.length - 1] || null;
  const status = latest?.top ? weightedStatus(weightedSeries)
    : latest?.bwTop ? bodyweightStatus(bodyweightSeries)
    : null;

  return { name, fillRIR, fillFromRatings, sessions, weightedSeries, bodyweightSeries, bwBestByLevel, excludedSubs, status };
}

function addRolling(series) {
  series.forEach((p, i) => {
    const w = series.slice(Math.max(0, i - ROLLING_WINDOW + 1), i + 1);
    p.rolling = w.reduce((a, x) => a + x.score, 0) / w.length;
  });
}

// Latest completed session vs the median of the previous STATUS_LOOKBACK.
export function weightedStatus(series) {
  if (series.length < MIN_SESSIONS + 1) return null;
  const latest = series[series.length - 1];
  const prev = series.slice(-(STATUS_LOOKBACK + 1), -1).map(p => p.score);
  const base = median(prev);
  if (!(base > 0)) return null;
  const pct = latest.score / base - 1;
  const dir = pct > STATUS_BAND ? "up" : pct < -STATUS_BAND ? "down" : "hold";
  return { kind: "weighted", dir, pct, latest: latest.score, base, date: latest.date };
}

// Bodyweight: best reps at the latest session's level vs the median of the
// previous sessions at that same level. No load, so the band is in reps.
export function bodyweightStatus(series) {
  const latest = series[series.length - 1];
  if (!latest) return null;
  const level = latest.top.level;
  const prev = series.slice(0, -1).filter(s => s.levels[level]).slice(-STATUS_LOOKBACK).map(s => s.levels[level].reps);
  if (prev.length < MIN_SESSIONS) return null;
  const base = median(prev);
  const diff = latest.levels[level].reps - base;
  const dir = diff >= BW_STATUS_REPS ? "up" : diff <= -BW_STATUS_REPS ? "down" : "hold";
  return { kind: "bodyweight", dir, diff, level, latest: latest.levels[level].reps, base, date: latest.date };
}

// Today's (unsaved) best weighted score, with unrated sets filled from the
// exercise's own median — for the live PR tag.
export function bestScoreOf(sets, { trackingType, fillRIR }) {
  let best = null;
  (sets || []).forEach(s => {
    const sc = scoreSet(s, { trackingType, fillRIR });
    if (sc.kind === "weighted" && (!best || sc.score > best.score)) best = sc;
  });
  return best;
}

// Short text for a status, shared by the card and Performance Analysis.
export const statusText = s => {
  if (!s) return null;
  const word = { up: "Stronger", hold: "Holding", down: "Down" }[s.dir];
  const arrow = { up: "↑", hold: "→", down: "↓" }[s.dir];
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
  down: { color: "#b91c1c", bg: "#fee2e2" },
};
