// Read-only check of src/progress.js against real logged history.
//
//   node scripts/check-progress.mjs <Name> [--top N] [--all] [--only <exercise-id>] [--bodyweight <lbs>]
//
// --bodyweight previews a body weight without saving it; otherwise the
// body weights saved in Settings are used.
//
// Only issues GET requests to Firestore's REST API — never writes. Runs the
// exact src/progress.js the app ships, then prints each exercise's session
// series, its card status, and which sets were scored with an estimated RIR.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const src = await readFile(path.join(here, "../src/progress.js"), "utf8");
const P = await import("data:text/javascript;base64," + Buffer.from(src).toString("base64"));
const C = await import("data:text/javascript;base64," + Buffer.from(await readFile(path.join(here, "../src/constants.js"), "utf8")).toString("base64"));

const args = process.argv.slice(2);
const name = args.find(a => !a.startsWith("--") && !["--top", "--only", "--bodyweight"].includes(args[args.indexOf(a) - 1]));
if (!name) { console.error("usage: node scripts/check-progress.mjs <Name> [--top N] [--all] [--only <exercise-id>]"); process.exit(1); }
const flag = f => args.includes(f);
const opt = f => (args.includes(f) ? args[args.indexOf(f) + 1] : null);
const top = parseInt(opt("--top") || "10", 10);

const PROJECT = "workout-app-dca55";
const BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
const canon = n => n.trim().charAt(0).toUpperCase() + n.trim().slice(1).toLowerCase();

const val = v => {
  const [k, x] = Object.entries(v)[0];
  if (k === "mapValue") return Object.fromEntries(Object.entries(x.fields || {}).map(([a, b]) => [a, val(b)]));
  if (k === "arrayValue") return (x.values || []).map(val);
  if (k === "integerValue") return Number(x);
  if (k === "nullValue") return null;
  return x;
};
async function list(p) {
  const out = []; let tok = "";
  for (;;) {
    const res = await fetch(`${BASE}/${p}?pageSize=300${tok ? `&pageToken=${tok}` : ""}`);
    if (!res.ok) throw new Error(`GET ${p}: ${res.status}`);
    const d = await res.json();
    (d.documents || []).forEach(doc => out.push({ _id: doc.name.split("/").pop(), ...Object.fromEntries(Object.entries(doc.fields || {}).map(([a, b]) => [a, val(b)])) }));
    if (!d.nextPageToken) return out;
    tok = d.nextPageToken;
  }
}

const f1 = n => (n == null ? "—" : n.toFixed(1));
const pct = p => `${p >= 0 ? "+" : ""}${(p * 100).toFixed(1)}%`;
const setStr = x => `${x.bodyLbs ? `BW${x.bodyLbs}+${x.added}` : x.weight}×${x.reps} @${x.rir}${x.estimated ? "(est)" : ""}`;
const statusStr = s => {
  if (!s) return "no status (needs ≥" + (P.MIN_SESSIONS + 1) + " sessions)";
  if (s.dir === "building") return `building a baseline: ${s.buildingCount} of ${P.MIN_SESSIONS} earlier sessions as ${s.position}`;
  const arrow = { up: "↑ Stronger", hold: "→ Holding", dip: "↘ Dip (one session, unconfirmed)", down: "↓ Down (confirmed: 2 sessions)", explained: "↘ Low but rated 1–2 (explained, not a Dip/Down)" }[s.dir];
  return s.kind === "weighted"
    ? `${arrow} ${pct(s.pct)}  (latest ${f1(s.latest)} vs median of previous ${P.STATUS_LOOKBACK}${s.position ? ` as ${s.position}` : ""}: ${f1(s.base)})`
    : `${arrow} ${s.diff >= 0 ? "+" : ""}${s.diff} reps at level "${s.level}"  (latest ${s.latest} vs median ${s.base})`;
};

const exercises = await list(`programs/${encodeURIComponent(canon(name))}/exercises`);
const metaRes = await fetch(`${BASE}/programs/${encodeURIComponent(canon(name))}`);
const meta = metaRes.ok ? Object.fromEntries(Object.entries((await metaRes.json()).fields || {}).map(([a, b]) => [a, val(b)])) : {};
const bodyweights = opt("--bodyweight") ? [{ date: "1/1/20", lbs: Number(opt("--bodyweight")) }] : (meta.bodyweights || []);
console.log(`Body weight: ${bodyweights.length ? bodyweights.map(b => `${b.lbs} (${b.date})`).join(", ") + (opt("--bodyweight") ? " [preview only, not saved]" : "") : "none saved"}`);
// Same muscle-group positions the app works out (1st chest, 2nd chest…).
const annotated = P.annotateGroupPositions(exercises.map(e => ({ ...e, id: e.id || e._id })), ex => C.resolveMuscleGroup(ex.name, ex.muscleGroup), (ex, g) => C.inferAlsoWorks(ex.name, g));
const analyzed = annotated
  .filter(e => (e.log || []).length)
  .map(e => ({ e, a: P.analyzeExercise(e, { bodyweights }) }))
  .sort((x, y) => y.a.sessions.length - x.a.sessions.length);

const picked = opt("--only") ? analyzed.filter(x => x.e.id === opt("--only") || x.e._id === opt("--only"))
  : flag("--all") ? analyzed : analyzed.slice(0, top);

console.log(`Constants: STATUS_BAND=${P.STATUS_BAND} MIN_SESSIONS=${P.MIN_SESSIONS} LOOKBACK=${P.STATUS_LOOKBACK} BW_STATUS_REPS=${P.BW_STATUS_REPS} DEFAULT_RIR_FALLBACK=${P.DEFAULT_RIR_FALLBACK} ROLLING=${P.ROLLING_WINDOW}`);
console.log(`${analyzed.length} exercises with history; showing ${picked.length}\n`);

for (const { e, a } of picked) {
  console.log("═".repeat(78));
  console.log(`${e.name}  [${e.trackingType}/${e.exType}]  ${a.sessions.length} sessions · fill RIR ${a.fillRIR}${a.fillFromRatings ? " (own median)" : " (fallback)"}`);
  if (a.unscored) {
    console.log(`NOT SCORED (type "${a.trackingType}"): history only. Best measured value per session: ${a.measureSeries.map(m => `${m.date} ${m.best ?? "—"}${m.unread.length ? ` [unread ${JSON.stringify(m.unread)}]` : ""}`).join(", ")}`);
    continue;
  }
  if (a.days) console.log(`DONE ON: ${a.days.join(", ")}`);
  console.log(`STATUS: ${a.addedLoad && !a.status ? "no status — weighted sets are added load (needs a bodyweight setting)" : statusStr(a.status)}${a.addedLoad ? "  [added-load exercise]" : ""}`);
  if (a.weightedSeries.length) {
    console.log("  Weighted   date       top set            effR  zone                            score  rolling");
    a.weightedSeries.forEach(p => console.log(
      `             ${p.date.padEnd(9)}  ${setStr(p.top).padEnd(17)}  ${String(p.top.effReps).padStart(4)}  ${P.ZONE_LABELS[p.top.zone].padEnd(30)}  ${f1(p.score).padStart(6)}  ${f1(p.rolling).padStart(6)}${p.rating ? `  rated ${p.rating}/5` : ""}  ${p.dayKey || ""} ${P.positionText(p.groupPos, p.group) || ""}`));
  }
  if (a.bodyweightSeries.length) {
    console.log("  Bodyweight date       best reps (level)");
    a.bodyweightSeries.forEach(p => console.log(
      `             ${p.date.padEnd(9)}  ${Object.values(p.levels).map(x => `${x.reps} (${x.level}${x.variation ? ` · ${x.variation}` : ""})`).join(", ")}`));
    console.log(`  Best per level: ${Object.values(a.bwBestByLevel).map(x => `${x.level} ${x.reps} on ${x.date}`).join("; ")}`);
  }
  const est = a.sessions.flatMap(s => s.estimated.map(x => ({ ...x, date: s.date })));
  console.log(`  Estimated-RIR sets: ${est.length}${est.length ? " → " + est.map(x => `${x.date} ${x.kind === "weighted" ? setStr(x) : `BW×${x.reps}`}`).join(", ") : ""}`);
  const skipped = a.sessions.flatMap(s => s.skipped.map(x => `${s.date} ${x.reason === "reps not a number" ? JSON.stringify(x.raw.perf) + " " : ""}(${x.reason}${x.raw.weight ? `, weight ${x.raw.weight}` : ""})`));
  if (skipped.length) console.log(`  Skipped for scoring (kept in history): ${skipped.join(", ")}`);
  const merged = a.sessions.filter(s => s.mergedEntries > 1).map(s => `${s.date} (${s.mergedEntries} entries)`);
  if (merged.length) console.log(`  Same-date entries merged: ${merged.join(", ")}`);
  if (a.excludedSubs.length) console.log(`  Excluded subs logged under this exercise: ${a.excludedSubs.map(x => `${x.date} ← ${x.subName}`).join(", ")}`);
}

console.log("\n" + "═".repeat(78));
console.log("Not scored (tracking type isn't reps): " + analyzed.filter(x => x.a.unscored).map(x => `${x.e.name} (${x.e.trackingType}, ${x.a.measureSeries.length} sessions)`).join("; "));

// Exercises whose type doesn't match what was logged — fix by hand in the app.
const TYPE_SUSPECTS = ["sled-push", "walking-lunges"]; // Leg Press left the program
console.log("\n" + "═".repeat(78));
console.log("Exercise types to fix by hand in the app (not changed by this script):");
exercises.filter(e => TYPE_SUSPECTS.includes(e.id || e._id)).forEach(e =>
  console.log(`  ${e.name}: set as ${e.trackingType}/${e.exType}; first logged set ${JSON.stringify((e.log?.[0]?.sets || [])[0] || {})}`));
