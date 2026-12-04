# Progression tracking — spec

Status: **Phase 1 built** on branch `progression-phase1` (2026-12-03), awaiting review. Phases 2+ are planned, not built.

Goal: show whether each exercise is getting stronger, holding, or declining,
and (later) the rate of progression. A guideline for one person to interpret,
not a safe/unsafe verdict. The app covers strength, hypertrophy (mostly 8–15
reps, often to failure), calisthenics and circuits, so nothing assumes one style.

## Where we left off (2026-12-04)

- Live on main: Phase 1, ratings, body weight + bodyweight kinds + level
  chip, training phases + weekly rate. Phase 2 is done.
- Backlog (not scheduled): holds scoring (longest hold per level), distance
  units, zones (Phase 3), optional daily Firestore backup, same-day
  baseline option, the April–July legacy history (import or leave).

## Hard rules

- **Computed only.** Never change stored data, never migrate, never write to
  Firestore for this feature. Every logged set stays in history.
- Scores are only ever compared **within the same exercise**.
- All thresholds live as named constants in `src/progress.js`.
- Firestore rules and the legacy `sessions/{name}_{day}` collections are out of
  scope (see "Separate tasks").

## Scoring

- Effort: RPE converts to RIR as `RIR = 10 − RPE`; one calculation in RIR.
- **Trend score = RIR-adjusted Epley:** `weight × (1 + (reps + RIR) / 30)`,
  for every rep range. (Weight × effective reps was rejected: it reads a normal
  double-progression step like 100×12 → 110×9 as a −15% drop.)
- **Zone label** depends on effective reps (`reps + RIR`) and only changes what
  the number is called, never how it is calculated:
  - ≤ 8 → "Est. 1RM"
  - 9–15 → "Performance"
  - 16+ → "Performance (lower confidence)"
- A session's score for an exercise = its **best set's** score.
- **Missing RIR/RPE:** use that exercise's own **median logged RIR**; if the
  exercise has no ratings at all, fall back to **1** (matches `calc1RM`). Such
  sets are marked `estimated` in the data the chart reads.

## Cleaning rules (`src/progress.js`)

- Group log entries into sessions **by date**; two entries for the same
  exercise on one date are one session.
- Reps text: `"5+5"` → 10 (sum of `+` parts). Anything else non-numeric
  (`"10-9-8"`, `"40yards"`) is skipped **for scoring only** — kept in history,
  never altered.
- A log entry marked as a substitution whose `subName` isn't this exercise's
  own name is someone else's numbers logged under the original (3 such entries
  today: Latpull Down Machine ← Pullups, Walking Lunges ← Pendulum squat ×2).
  **Excluded** from the original's series; stored data untouched.
- **Only `reps`-type exercises are scored** (`SCORED_TRACKING_TYPES`).
  Distance, laps, time and height get no Epley score and no status — a wrong
  number is worse than none — just history and their best measured value per
  session. Today that's Leg Press (laps — no longer in the program, no fix
  needed), Box Jumps (height), Sled Push and Walking Lunges (distance).
  Sled Push is to be set to distance + weight by hand in the app. Within reps-type exercises, any
  non-bodyweight set with weight > 0 and a numeric rep count is a weighted set.
- Warm-ups can't be identified; best-set scoring makes them irrelevant.
- Bodyweight sets (`bw`) get **no Epley score**. They're tracked as best reps
  per level (`level`, or "unlabeled" for sets logged before levels existed),
  with the user's name for that version when given.
- Exercises with both weighted and bodyweight sets (Pullups, Dips) get **two
  series** under one exercise: "Weighted" and "Bodyweight" (by level).
- **Added-load exercises** (≥ 20% of scored sets bodyweight,
  `ADDED_LOAD_BW_SHARE` — today Pullups and Dips): the weighted series counts
  only the added weight, so it's charted with **no status** until a bodyweight
  setting exists (Phase 2). Their bodyweight series keeps its status.
- Supersets' B side (`weight2`/`perf2`) belongs to a different exercise and is
  ignored here.

## Card status (Phase 1)

- Based on the **last completed (logged) session only** — no live updating
  while today's sets are being entered.
- Weighted: latest session's score vs the **median of the previous 3
  sessions**. ↑ Stronger if > +2.5% (immediate), → Holding within ±2.5%.
- **Down needs confirmation:** a first session below −2.5% shows a muted
  "↘ Dip". It becomes **↓ Down** only when the session before it was also
  below the band against *its* previous 3. One off day never reads as a decline.
- Shown only when there are at least **3 previous sessions** (so the median
  is always of 3) — never alarms on thin history.
- Bodyweight-only exercises: same rule (including dip → confirmed down) on
  best reps **at the latest session's level**, with a band of ±1 rep
  (`BW_STATUS_REPS`) since there's no load.
- If the latest session had weighted sets, the card uses the weighted series;
  otherwise the bodyweight one.

## PR tag

Uses the same Epley score. Today's best set (RIR as entered, else the
exercise's median) vs the **previous session's** best score — same comparison
window as before. Bodyweight sets still don't earn a PR.

## Trend chart (Performance Analysis)

One dot per session for the score, a trailing rolling-average line
(`ROLLING_WINDOW` sessions), dates. Tapping a dot shows the top set's
weight × reps, RIR (marked "est." if estimated) and its zone label.
Bodyweight: best reps per session, colored by level, plus best reps per level.

## Phases

1. **Phase 1 (approved):** `src/progress.js`, `ProgressChart.jsx`, card status,
   Analysis chart, PR tag on the Epley score, read-only check script
   (`scripts/check-progress.mjs`).
2. **Phase 2 (approved order, 2026-12-03):**
   a. **Ratings (built on `phase2-ratings`; replaces the tags idea).**
      User decision 2026-12-03: no tags, no "Off day" switch, no guessing
      from note words — notes stay free text ("ugly sets", "tight hips"),
      shown back but never interpreted. Instead an optional **1–5 rating**:
      after confirming "Log session", "How was this workout?" (1 Tough one ·
      2 Rough · 3 OK · 4 Good · 5 Awesome, or Skip — gentle wording on
      purpose), plus an optional per-exercise RATE IT row (exercise rating
      wins). Auto-logged sessions are unrated. A low session rated 1–2 reads
      "Low · rated n/5" instead of Dip/Down and is left out of the baseline
      (`EXPLAINED_MAX_RATING = 2`); unrated sessions count normally.
   b. **Bodyweight setting (built on `phase2-bodyweight`).** Settings →
      Body weight, one value per day, saved as `bodyweights: [{date, lbs}]`
      on the profile. Added-load lifts (Pullups, Dips) then score body
      weight as of each session's date + added weight, bodyweight and
      weighted sessions in one series with a normal status; PR uses the same.
      Bodyweight kinds (user decision 2026-12-03 — levels, not guessed
      percentages): **whole body** (pull-ups, chin-ups, dips, muscle-ups,
      HSPU — by name, `FULL_BODY_RE`) = body + added weight; **partial**
      (push-ups, rows, pelican curls, BW skull crushers — guessed when ≥ 20%
      of sets are bodyweight) = best reps at the same level AND same added
      weight, so a new vest weight starts fresh instead of reading as a drop;
      **none** = normal lift. Per-exercise override in the program editor
      ("Body weight in this lift", stored as slot `bodyweightMode`).
      **Logging (user decision 2026-12-03, fewer taps):** bodyweight
      exercises show a level chip + weight box instead of the BW button —
      tap the chip → Std/Easy/Med/Hard (or a saved name), type a weight only
      if added (vest/belt); empty = bodyweight. Level carries from last time
      and the set above; a drop set goes one level easier with no weight.
      Later: holds (planche, handstand, L-sit) as longest hold at the same
      level once time-tracked exercises are scored.
   c+d. **Training phases + rate (built on `phase2-phases`).** Settings →
      Training phases, **off by default** (nothing changes when off). Start
      Cut / Maintain / Gain / Deload today with an optional length in weeks;
      deload defaults to 1 week and 70% of working weight (editable). Stored
      as `phasesOn` and `phases: [{phase, start, weeks?, pct?}]` (`none`
      ends a phase early). A deload pauses the phase around it and hands
      back after its length. Readings: cut → a drop to −5% is "expected",
      not a Dip/Down; maintain → ±5% is Holding; deload sessions are
      explained and left out of baselines; gain as usual. "Flag" = only the
      Dip/Down badge, no pop-ups. Rate = least-squares %/week over the
      running phase (else the last 6 weeks), ≥ 3 sessions. During a deload
      each card shows pct × the last normal top set and RIR 3–4 / RPE 6–7
      (bodyweight: same level, ~⅓ fewer reps). Per-phase overview in
      Settings: workouts, average rating, each lift's first → last change
      and %/week, lifts falling faster than 1%/week highlighted. Chart
      shades phases. All thresholds are named constants in progress.js.
3a. **Workout context (built on `phase3-context`, user decisions 2026-12-04).**
   One shared history per exercise mixes splits, days and positions, so
   comparisons are like-for-like by **muscle-group position**: the 1st, 2nd,
   3rd… exercise for that muscle group in that workout (not overall order —
   an upper day mixes groups). Status compares only with sessions at the
   same position; with fewer than 3 it reads "Building baseline n/3" (new
   split or new order). New log entries store `order` (as actually done,
   session reorders included), `group`, `groupPos`; older entries get them
   worked out from program order (`annotateGroupPositions`, computed only).
   Lifts done on 2+ days of the split are noted; each compared session shows
   its day. Phases still only change how a drop is read; a note shows when
   the sessions compared with were in another phase. Rejected: matching by
   phase (cuts can be years apart), backdated phases.
   Muscle groups: "Arms" is split into **Biceps** and **Triceps** (user
   decision 2026-12-04). Exercises stored as "Arms" are sorted by name when
   read (`resolveMuscleGroup`: curls → Biceps; extensions, skullcrushers,
   dips, pushdowns, kickbacks, presses → Triceps); stored values unchanged.
   The AI classifier now returns the new groups.
   **Main muscle + "also works" (user decision 2026-12-04, option B):**
   compound lifts work more than one muscle (a dip or incline press also
   works triceps and shoulders; rows/pull-ups also work biceps). Each
   exercise keeps its main group (dips → Chest, with the presses) plus an
   "also works" list, guessed by movement (`inferAlsoWorks`) and editable in
   the program editor (slot `alsoWorks`; null = auto). A lift's position
   counts every earlier exercise that worked its main muscle as main OR
   also-works: "3rd exercise working triceps" after a press and dips.
3b. **Single leg / single arm (2026-12-04).** A one-sided version logs to
   its own history ("Leg Extensions (Single Leg)", id `leg-extensions-single-leg`,
   `unilateralVariant`), so it's never compared with two-sided sets. Set per
   exercise in the editor / Add exercise (slot `unilateral`) or per session
   with the card switch (`entry.unilateral`); the exercise-list entry is
   created on first log. "Leg"/"Arm" follows the muscle group.
3. Zones: tag each session's top set strength (1–5) / hypertrophy (6–15) /
   endurance (16+) and show the rate per zone.
4. Later: readiness taps (sleep, soreness, stress 1–5) and a "what's going on?"
   check-in after a notable drop or jump — optional fields on the session and
   log entry. Nothing in Phases 1–3 may block these.

## Session notes

Each session's note is shown on its tapped chart point and in the status
explanation (tap the badge). Display only — notes aren't interpreted.

## Backlog (not scheduled)

- **Distance exercises (small change, ~1 session of work, 3–4 files, no
  data migration):** distance types get a unit per exercise (yards or feet)
  instead of the generic "Distance" placeholder, plus the existing BW toggle
  for bodyweight vs added weight. Old entries keep their numbers; Walking
  Lunges' "7" was laps and stays as logged. Files: `constants.js` (TRACK
  units), `AddModal.jsx` / `EditorExRow.jsx` (pick the unit), `SetRow.jsx`
  (placeholder/label).
- **"Why was this session off?" tag** (sleep, stress, fatigue, pain/form
  change, …) — the later check-in; it should read from and write to the same
  session note so existing notes count.
- **Different machine / equipment for a session (user decision 2026-12-03):**
  sometimes the exact machine isn't available. Past data stays as logged
  (e.g. Seated Machine Press on Hammer Strength incline from 11/16). Needs a
  feature so a session can be marked as different equipment and not read
  as stronger/weaker — likely one of the session tags below.
- **Same exercise on two days / two machines:** Seated Machine Press mixes
  Upper B sessions (as a substitute, ~160 lb) with Upper A (~135 lb) and,
  from 11/16, a different machine (Hammer Strength incline, per the note).
  One series then swings with the day, not the lifter. Simplest fix is
  logging a different machine as its own exercise; an optional code fix is
  to compare against the previous 3 sessions *from the same workout day*
  when there are enough.

## Data facts (audit, 2026-12-03)

- History: `programs/{name}/exercises/{id}.log[]`, per user (by name), across
  all splits. Starts 7/26/26.
- 55% of sets with reps have no RIR/RPE; no RPE data exists.
- Legacy `sessions/{name}_{day}` holds 90 sessions / 863 sets (4/4/26–7/21/26)
  not in the catalog: 653 sets nameable from git history, 210 not. **Not
  imported** — revisit after Phase 1.

## Separate tasks (not this feature)

- **Decision (2026-12-03): no accounts, emails or passwords until the app
  goes to the App Store / Google Play.** Data is first names and workout
  numbers only, and the user prefers not to hold personal details. Stage 3
  below is on hold until then; stages 1–2 are optional (no personal info).
- **Firestore rules** are `allow read, write: if true`, and other people
  already use the app. Staged so nobody is locked out:
  1. App change: wait for the anonymous sign-in before any Firestore read or
     write (today a returning user's data starts loading before sign-in
     finishes). Ship it and give devices a few days to update.
  2. Rules (in `firestore.rules`, reviewed): require signed-in access, allow
     only the known collections, legacy `sessions/drafts/settings`
     read-only. A speed bump only — anyone can sign in anonymously.
  3. Real per-user protection: tie each name to the devices/accounts allowed
     to use it (sign-in method to be chosen), then rules restrict
     `programs/{name}` to its owner, with a narrow path for push-to-friend
     and shared splits. `scripts/check-progress.mjs` will need a sign-in
     token after step 2.
