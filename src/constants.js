// Distance and Height are measurements taken *during* a rep, not a rep count
// themselves (e.g. a broad jump: how far, and how many jumps) — pairWithReps
// adds a fixed companion Reps column automatically, no extra setup needed.
export const TRACK = [
  { key: "reps",     label: "Reps",     ph: "e.g. 10" },
  { key: "laps",     label: "Laps",     ph: "e.g. 3" },
  { key: "time",     label: "Time",     ph: "e.g. 45 sec" },
  { key: "distance", label: "Distance", ph: "e.g. 8 ft", pairWithReps: true },
  { key: "height",   label: "Height",   ph: "e.g. 24 in", pairWithReps: true },
];
export const EX_TYPES = [
  { key: "compound",     label: "Compound" },
  { key: "isolation",   label: "Isolation" },
  { key: "carries",     label: "Carries" },
  { key: "plyometric",  label: "Plyometric" },
  { key: "conditioning",label: "Cardio / Conditioning" },
];
export const MUSCLE_GROUPS = ["Chest", "Back", "Shoulders", "Legs", "Biceps", "Triceps", "Core", "Other"];

// Best-effort default for exercises that predate the muscle group field (or
// skip picking one) — keyword match against the name. Always overridable;
// this just saves a tap for the common case instead of defaulting to "Other".
const MUSCLE_GROUP_KEYWORDS = [
  { group: "Chest",     words: ["bench", "chest", "fly", "flye", "flyes", "pec", "incline press", "decline press", "dip", "dips", "crossover", "pec deck"] },
  { group: "Back",      words: ["row", "pulldown", "pull-down", "pullup", "pull-up", "chinup", "chin-up", "lat", "deadlift", "rdl", "shrug", "pullover"] },
  { group: "Shoulders", words: ["shoulder", "ohp", "overhead press", "military press", "lateral raise", "rear delt", "face pull", "upright row", "delt", "arnold press"] },
  { group: "Legs",      words: ["squat", "leg", "lunge", "calf", "calves", "hamstring", "quad", "glute", "hip thrust", "step-up", "step up", "adduction", "abduction"] },
  { group: "Triceps",   words: ["tricep", "triceps", "skull", "skullcrusher", "skullcrushers", "skull crusher", "skull crushers", "overhead extension", "pushdown", "push-down", "kickback", "french press", "close grip", "jm press"] },
  { group: "Biceps",    words: ["curl", "curls", "bicep", "biceps", "preacher", "hammer", "forearm", "chin-up curl"] },
  { group: "Core",      words: ["abs", "ab wheel", "ab roller", "core", "crunch", "plank", "sit-up", "situp", "woodchop", "oblique", "hanging raise"] },
];
// Matches whole words/phrases only — a raw substring check would let "ab"
// fire inside "cable" or "table", mistagging an unrelated exercise.
const wordBoundaryMatch = (haystack, phrase) => new RegExp(`\\b${phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(haystack);
// Single-leg / single-arm version of an exercise: its own name and history,
// so one-sided sets are never compared with two-sided ones.
// "Leg Extensions" → { id: "leg-extensions-single-leg", name: "Leg Extensions (Single Leg)" }
export const unilateralSide = group => (group === "Legs" ? "Leg" : "Arm");
export const unilateralVariant = (baseName, group) => {
  const base = String(baseName || "").replace(/\s*\(single (leg|arm)\)\s*$/i, "").trim();
  const name = `${titleCase(base)} (Single ${unilateralSide(group)})`;
  return { id: slugify(name), name, side: unilateralSide(group) };
};

// Exercises saved before "Arms" was split into Biceps and Triceps are
// sorted by name when read (curl → Biceps, extension/pushdown → Triceps).
// Stored values are never rewritten.
export const resolveMuscleGroup = (name, stored) => {
  if (stored && stored !== "Arms") return stored;
  const inferred = inferMuscleGroup(name);
  if (stored === "Arms") {
    if (inferred === "Biceps" || inferred === "Triceps") return inferred;
    if (/\bdips?\b/i.test(name || "")) return "Chest"; // compound, filed with presses
    return /tri|exten|skull|pushdown|push-down|kickback|press/i.test(name || "") ? "Triceps" : "Biceps";
  }
  return inferred;
};
// Other muscles a compound lift also works (a dip or incline press also
// works triceps and shoulders; rows and pull-ups also work biceps). Used to
// count what was already worked earlier in a workout. Editable per exercise
// (slot.alsoWorks); this is the automatic guess.
export const inferAlsoWorks = (name, main) => {
  const n = (name || "").toLowerCase();
  const has = re => re.test(n);
  if (main === "Chest") {
    if (has(/\b(fly|flye|flyes|flies|crossover|pec deck)\b/)) return ["Shoulders"];
    if (has(/press|\bdips?\b|push[\s-]?ups?|bench/)) return ["Triceps", "Shoulders"];
  }
  if (main === "Shoulders" && has(/press|ohp|arnold|push press|military/)) return ["Triceps"];
  if (main === "Back") {
    if (has(/deadlift|rdl|good morning/)) return ["Legs"];
    if (has(/row|pulldown|pull-down|pull down|latpull|pull[\s-]?ups?|chin[\s-]?ups?|\blat\b|muscle[\s-]?ups?/)) return ["Biceps"];
  }
  if (main === "Legs" && has(/deadlift|rdl|good morning/)) return ["Back"];
  if (main === "Triceps" && has(/close grip|jm press/)) return ["Chest"];
  return [];
};
export const inferMuscleGroup = name => {
  const n = (name || "").toLowerCase();
  for (const { group, words } of MUSCLE_GROUP_KEYWORDS) {
    if (words.some(w => wordBoundaryMatch(n, w))) return group;
  }
  return "Other";
};
export const DAYS = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
export const TODAY = () => { const d = new Date(); return `${d.getMonth()+1}/${d.getDate()}/${String(d.getFullYear()).slice(2)}`; };
export const TODAYFMT = () => { const d = new Date(); return `${DAYS[d.getDay()]} ${d.getMonth()+1}/${d.getDate()}/${String(d.getFullYear()).slice(2)}`; };
export const parseDateStr = str => {
  if (!str) return null;
  const [m,d,y] = str.split("/");
  return new Date(2000+parseInt(y), parseInt(m)-1, parseInt(d));
};
export const fmtDate = str => {
  const dt = parseDateStr(str);
  if (!dt) return null;
  const [m,d,y] = str.split("/");
  return `${DAYS[dt.getDay()]} ${m}/${d}/${y}`;
};
export const copy = x => JSON.parse(JSON.stringify(x));
export const uid = () => `ex_${Date.now()}_${Math.random().toString(36).slice(2,5)}`;
export const newSplitId = () => `sp_${Date.now()}_${Math.random().toString(36).slice(2,5)}`;
export const roundTo = (n, step) => Math.round(n / step) * step;
export const PCTS = [95, 90, 85, 80, 75, 70, 65];
export const AUTO_LOG_HOURS = 3;

// Per-word title case for user-typed titles (splits, days, exercises) — leaves
// already-all-caps tokens (DB, RDL, OHP) alone.
export const titleCase = name => (name || "").trim().split(/\s+/).map(w => {
  if (w.length > 1 && w === w.toUpperCase() && /[A-Z]/.test(w)) return w;
  return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
}).join(" ");

// Deterministic exercise catalog id derived from the name — same exercise name
// always resolves to the same id, across splits, devices, and shared copies.
export const slugify = name => (name || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "exercise";

export const inp = {
  background:"#f8f8f8", border:"1px solid #e8e8e8", borderRadius:7,
  padding:"7px 9px", color:"#0a0a0a", fontSize:13, fontFamily:"Barlow,sans-serif",
  outline:"none", width:"100%", boxSizing:"border-box",
};
