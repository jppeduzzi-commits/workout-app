import { db } from "./firebase";
import { doc, getDoc, getDocFromServer, setDoc, getDocs, deleteDoc, collection, query, where, documentId, arrayUnion, arrayRemove, increment, writeBatch, addDoc, orderBy, limit } from "firebase/firestore";
import { copy, slugify, titleCase, newSplitId } from "./constants";

// Primary data key is the user's canonical NAME, not Firebase UID.
// UID is anonymous and device-specific — name works across any device.
//
// Firestore paths:
//   programs/{name}                              → { activeSplitId, effortScale, autoLog, exerciseCatalogMigratedAt }
//   programs/{name}/splits/{splitId}             → { id, name, days, program, createdAt, sharedFrom?: {owner, splitId} }
//   programs/{name}/splits/{splitId}/sessions/{dayKey} → { sessions: [] }
//   programs/{name}/splits/{splitId}/drafts/{dayKey}   → { draft: {}, savedAt }
//   programs/{name}/exercises/{exerciseId}       → { id, name, trackingType, exType, createdAt, log: [] }
//     exerciseId is a deterministic slug of the name (see slugify) — same exercise
//     resolves to the same doc no matter which split/day it's logged under.
//   usernames/{name_lower}                       → { name } — for push-to-friend

// Canonical account key. Whitespace is collapsed so "Josh  Smith" and
// " Josh Smith " are the same account; the rest of the historical casing
// rule (first letter up, rest down) is kept so existing accounts keep
// resolving to the exact document they already have.
export const canonicalName = n => {
  const t = String(n || "").trim().replace(/\s+/g, " ");
  return t ? t.charAt(0).toUpperCase() + t.slice(1).toLowerCase() : "";
};
const can = canonicalName;
// Names become Firestore document ids: no path separators or dot-only ids.
export const nameProblem = n => {
  const t = String(n || "").trim().replace(/\s+/g, " ");
  if (!t) return "Enter a name.";
  if (t.length > 40) return "That name is too long (40 characters max).";
  if (/[/\\]/.test(t) || t === "." || t === ".." || /^__.*__$/.test(t)) return "Names can't contain / or \\.";
  return null;
};

// Firestore reads (especially getDocFromServer) can hang forever when the
// connection goes stale — e.g. after a reload or the phone sleeping —
// instead of rejecting. Every load path races a timeout so the UI can
// fall back / show retry instead of spinning on "Loading..." forever.
export const withTimeout = (promise, ms = 12000) => Promise.race([
  promise,
  new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), ms)),
]);

// Server-fresh read with a timeout, falling back to the local cache copy
// (getDoc) if the server doesn't answer in time. Throws only if both fail,
// so callers can distinguish "no data" from "couldn't load".
async function getDocFresh(ref) {
  try { return await withTimeout(getDocFromServer(ref), 10000); }
  catch (e) { return await withTimeout(getDoc(ref), 8000); }
}

// ── User metadata ─────────────────────────────────────────────────────────────

// Write helpers in this file THROW on failure. They used to swallow errors,
// which made the UI report "saved" for writes that never landed (and, for
// session logging, clear the draft afterwards — losing the workout).
// Callers that are genuinely fire-and-forget catch explicitly.
export async function fbSaveUserMeta(name, data) {
  await setDoc(doc(db, "programs", can(name)), data, { merge: true });
}

const settingsFromMeta = meta => ({
  effortScale: meta.effortScale || (meta.showRIR === false ? "none" : "rir"),
  autoLog: meta.autoLog !== false,
  bodyweights: Array.isArray(meta.bodyweights) ? meta.bodyweights : [],
  phasesOn: meta.phasesOn === true,
  phases: Array.isArray(meta.phases) ? meta.phases : [],
  // Community is opt-in for new accounts. Accounts that predate the field
  // were already sharing under the old default, so an existing account with
  // no stored choice keeps sharing (and sees the notice) rather than being
  // silently flipped; App persists communityOn:false for brand-new names.
  communityOn: meta.communityOn !== false,
  communityNoticeSeen: meta.communityNoticeSeen === true,
});

// Old/partial split docs must never crash the UI or lose their identity:
// id comes from the document, days/program get safe shapes.
const normalizeSplit = (id, d) => ({
  ...d,
  id: d?.id || id,
  name: d?.name || "Untitled split",
  days: Array.isArray(d?.days) ? d.days.filter(Boolean) : Object.keys(d?.program || {}),
  program: (d?.program && typeof d.program === "object") ? d.program : {},
});

// ── Splits — loads from new subcollection; migrates old flat doc on first use ─

export async function fbLoadSplitsForUser(name) {
  // Throws on load failure. Returning "no splits" for a failed read made a
  // connection hiccup look like a brand-new account (and risked the user
  // recreating/overwriting on top of data that was actually there).
  const c = can(name);
  const newSnap = await withTimeout(getDocs(collection(db, "programs", c, "splits")), 12000);
  if (!newSnap.empty) {
    const splits = newSnap.docs.map(d => normalizeSplit(d.id, d.data()));
    const metaSnap = await withTimeout(getDoc(doc(db, "programs", c)), 10000);
    const meta = metaSnap.exists() ? metaSnap.data() : {};
    return {
      splits,
      activeSplitId: meta.activeSplitId || splits[0]?.id || null,
      settings: settingsFromMeta(meta),
      isNew: false,
    };
  }

  // No splits — check the profile doc (settings survive deleting every
  // split) and the legacy flat doc before calling this a new account.
  const oldSnap = await getDocFresh(doc(db, "programs", c));
  if (!oldSnap.exists()) return { splits: [], activeSplitId: null, settings: null, isNew: true };

  const data = oldSnap.data();
  let oldSplits = [], oldActiveId = null;

  if (Array.isArray(data.splits) && data.splits.length > 0) {
    oldSplits = data.splits.map(sp => normalizeSplit(sp.id, sp));
    oldActiveId = data.activeSplitId || null;
  } else {
    const prog = data.program || data;
    const days = Object.keys(prog).filter(k => prog[k]?.exercises);
    if (days.length > 0) {
      oldSplits = [{ id: "default", name: "Athletic Hypertrophy Split", days, program: copy(prog), createdAt: Date.now() }];
      oldActiveId = "default";
    }
  }
  if (oldSplits.length === 0) {
    // Profile exists but no splits: keep their settings (body weight,
    // phases, community choice) instead of resetting to defaults.
    return { splits: [], activeSplitId: null, settings: settingsFromMeta(data), isNew: false };
  }

  // Migrate each split into its own subcollection doc, and pull old sessions/drafts
  for (const split of oldSplits) {
    await setDoc(doc(db, "programs", c, "splits", split.id), split);
    for (const dayKey of (split.days || [])) {
      const sessSnap = await getDoc(doc(db, "sessions", `${c}_${dayKey}`));
      if (sessSnap.exists() && sessSnap.data().sessions?.length > 0)
        await setDoc(doc(db, "programs", c, "splits", split.id, "sessions", dayKey), { sessions: sessSnap.data().sessions });
      const draftSnap = await getDoc(doc(db, "drafts", `${c}_${dayKey}`));
      if (draftSnap.exists() && draftSnap.data().draft)
        await setDoc(doc(db, "programs", c, "splits", split.id, "drafts", dayKey),
          { draft: draftSnap.data().draft, savedAt: draftSnap.data().savedAt || null });
    }
  }

  const settingsSnap = await getDoc(doc(db, "settings", c));
  const legacy = settingsSnap.exists() ? settingsSnap.data() : {};
  const settings = settingsFromMeta({ ...legacy, ...data });
  // merge:true — a plain setDoc here used to wipe profile fields
  // (bodyweights, phases, community choice) during migration.
  await setDoc(doc(db, "programs", c), { activeSplitId: oldActiveId, effortScale: settings.effortScale, autoLog: settings.autoLog }, { merge: true });
  return { splits: oldSplits, activeSplitId: oldActiveId, settings, isNew: false };
}

export async function fbSaveSplit(name, split) {
  await setDoc(doc(db, "programs", can(name), "splits", split.id), split);
}

export async function fbDeleteSplit(name, splitId) {
  // Only the split doc goes; its sessions/drafts subcollections and the
  // exercise-catalog history stay (recoverable, and PRs keep working).
  await deleteDoc(doc(db, "programs", can(name), "splits", splitId));
}

// ── Exercise catalog — global per-user exercise identity + history ───────────

// Returns null on failure (not []) so callers keep whatever catalog they
// already have instead of treating a failed read as "no history".
export async function fbLoadExerciseCatalog(name) {
  try {
    const snap = await withTimeout(getDocs(collection(db, "programs", can(name), "exercises")), 12000);
    // A document created only by logging has no id field — use the doc's own.
    return snap.docs.map(d => ({ id: d.id, ...d.data() }));
  } catch(e) { console.error("fbLoadExerciseCatalog:", e); return null; }
}

export async function fbSaveExercise(name, exercise) {
  // Never let a partial save wipe history: an empty log array in a
  // create-style payload must not replace a real one.
  const { log, ...rest } = exercise;
  const payload = (Array.isArray(log) && log.length > 0) ? exercise : rest;
  await setDoc(doc(db, "programs", can(name), "exercises", exercise.id), payload, { merge: true });
}

// Used only when merging a duplicate exercise entry into another — the
// duplicate's log/subCounts have already been folded into the surviving
// entry, and every program slot that pointed at it has been repointed,
// before this is ever called.
export async function fbDeleteExercise(name, exerciseId) {
  await deleteDoc(doc(db, "programs", can(name), "exercises", exerciseId));
}

// ── Shared exercise database — NOT per-user; one collection everyone reads
// and writes into. Powers instant/free name→muscleGroup lookups and
// autocomplete suggestions once any user's AI classification has seen a
// given name before. Never dictates what a user's own exercise is called —
// it's purely a backstage alias table (aliases includes the canonical name
// itself, so a plain membership check covers both).
//   exerciseDatabase/{slug} → { id, name, muscleGroup, aliases: [] }
// ──────────────────────────────────────────────────────────────────────────

export async function fbLoadExerciseDatabase() {
  try {
    const snap = await withTimeout(getDocs(collection(db, "exerciseDatabase")), 12000);
    return snap.docs.map(d => d.data());
  } catch(e) { console.error("fbLoadExerciseDatabase:", e); return []; }
}

// `id` is the entry's canonical slug; `alias` is the specific name being
// recorded against it (may equal the canonical name on first creation).
export async function fbUpsertExerciseDatabaseEntry(id, name, muscleGroup, alias) {
  try {
    await setDoc(doc(db, "exerciseDatabase", id), { id, name, muscleGroup, aliases: arrayUnion(alias) }, { merge: true });
  } catch(e) { console.error("fbUpsertExerciseDatabaseEntry:", e); }
}

export async function fbAppendExerciseLog(name, exerciseId, logEntry) {
  await setDoc(doc(db, "programs", can(name), "exercises", exerciseId), { log: arrayUnion(logEntry) }, { merge: true });
}

// Full overwrite of an exercise's log array — used when correcting a
// specific historical entry (editing the most recently logged session),
// where arrayUnion's append-only semantics can't remove/replace an entry.
export async function fbSetExerciseLog(name, exerciseId, log) {
  await setDoc(doc(db, "programs", can(name), "exercises", exerciseId), { log }, { merge: true });
}

// Tallies how often a given substitute has been logged in place of an
// original exercise — stored on the ORIGINAL's catalog entry as
// subCounts.{substituteId}, so the substitution dropdown can surface
// someone's own frequent subs for that specific exercise. A soft frequency
// signal, not a strict ledger — fine to drift slightly on edits.
export async function fbRecordSubUsage(name, originalExerciseId, substituteExerciseId) {
  await setDoc(doc(db, "programs", can(name), "exercises", originalExerciseId), { subCounts: { [substituteExerciseId]: increment(1) } }, { merge: true });
}

// Batched lookup — Firestore "in" queries are capped at 30 ids per query.
export async function fbLoadExercisesByIds(name, ids) {
  const c = can(name);
  const unique = [...new Set(ids)].filter(Boolean);
  if (unique.length === 0) return {};
  const chunks = [];
  for (let i = 0; i < unique.length; i += 30) chunks.push(unique.slice(i, i + 30));
  try {
    const results = await Promise.all(chunks.map(chunk =>
      withTimeout(getDocs(query(collection(db, "programs", c, "exercises"), where(documentId(), "in", chunk))), 12000)
    ));
    const map = {};
    results.forEach(snap => snap.docs.forEach(d => { map[d.id] = d.data(); }));
    return map;
  } catch(e) { console.error("fbLoadExercisesByIds:", e); return {}; }
}

// One-time migration: tags every exercise slot across every split with a stable
// exerciseId, then backfills historical sessions into each exercise's global log.
// Gated by programs/{name}.exerciseCatalogMigratedAt so it only ever runs once.
export async function fbMigrateExerciseCatalog(name, splits) {
  const c = can(name);
  try {
    const metaSnap = await getDoc(doc(db, "programs", c));
    if (metaSnap.exists() && metaSnap.data().exerciseCatalogMigratedAt) return;

    const existing = await fbLoadExerciseCatalog(name);
    if (existing === null) return; // unknown catalog — minting entries now could overwrite real history
    const catalogMap = {}; // id -> catalog entry (in-memory, updated locally as we mint new ones)
    existing.forEach(e => { catalogMap[e.id] = e; });

    const newEntries = {};    // id -> entry, only the ones we mint during this pass
    const taggedSplits = [];  // every split, with all slots tagged (regardless of whether any changed)
    const dirtySplitIds = new Set(); // subset that actually need a Firestore write

    for (const split of splits) {
      let changed = false;
      const prog = copy(split.program || {});
      for (const dayKey of Object.keys(prog)) {
        const exs = prog[dayKey]?.exercises || [];
        exs.forEach(slot => {
          if (slot.exerciseId) return;
          const id = slugify(slot.name);
          if (!catalogMap[id]) {
            const entry = { id, name: titleCase(slot.name) || slot.name, trackingType: slot.trackingType || "reps", exType: slot.exType || "compound", createdAt: Date.now(), log: [] };
            catalogMap[id] = entry;
            newEntries[id] = entry;
          }
          slot.exerciseId = id;
          changed = true;
        });
      }
      taggedSplits.push({ ...split, program: prog });
      if (changed) dirtySplitIds.add(split.id);
    }

    // Write new catalog entries + tagged splits, chunked under Firestore's
    // 500-write batch limit. merge:true and no log field, so an entry that
    // already exists (created by logging) keeps its history.
    const writes1 = [
      ...Object.values(newEntries).map(entry => {
        const { log, ...rest } = entry;
        return [doc(db, "programs", c, "exercises", entry.id), rest, { merge: true }];
      }),
      ...taggedSplits.filter(s => dirtySplitIds.has(s.id)).map(split => [doc(db, "programs", c, "splits", split.id), split]),
    ];
    for (let i = 0; i < writes1.length; i += 400) {
      const batch = writeBatch(db);
      writes1.slice(i, i + 400).forEach(([ref, data, opts]) => batch.set(ref, data, opts));
      await batch.commit();
    }

    // Historical backfill: walk every split/day's logged sessions and append
    // each entry into its resolved exercise's global log.
    const logAppends = {}; // exerciseId -> [logEntry, ...]
    for (const split of taggedSplits) {
      for (const dayKey of Object.keys(split.program || {})) {
        const exs = split.program[dayKey]?.exercises || [];
        const slotById = {}; exs.forEach((s, i) => { slotById[s.id] = { ...s, index: i }; });
        const sessSnap = await getDoc(doc(db, "programs", c, "splits", split.id, "sessions", dayKey));
        const sessions = sessSnap.exists() ? (sessSnap.data().sessions || []) : [];
        sessions.forEach(session => {
          Object.keys(session.entries || {}).forEach(slotId => {
            const slot = slotById[slotId];
            if (!slot || !slot.exerciseId) return;
            const entry = session.entries[slotId];
            const logEntry = { date: session.date, splitId: split.id, dayKey, exerciseIndex: slot.index, sets: entry.sets || [], note: entry.note || null, isSub: entry.isSub || false, subName: entry.subName || null };
            (logAppends[slot.exerciseId] = logAppends[slot.exerciseId] || []).push(logEntry);
          });
        });
      }
    }

    const writes2 = Object.keys(logAppends).map(exerciseId =>
      [doc(db, "programs", c, "exercises", exerciseId), { log: arrayUnion(...logAppends[exerciseId]) }, { merge: true }]);
    writes2.push([doc(db, "programs", c), { exerciseCatalogMigratedAt: Date.now() }, { merge: true }]);
    for (let i = 0; i < writes2.length; i += 400) {
      const batch = writeBatch(db);
      writes2.slice(i, i + 400).forEach(([ref, data, opts]) => batch.set(ref, data, opts));
      await batch.commit();
    }
  } catch(e) { console.error("fbMigrateExerciseCatalog:", e); }
}

// ── Sessions ──────────────────────────────────────────────────────────────────

export async function fbLoadSessions(name, splitId, dayKey) {
  // Throws on load failure (after server + cache attempts time out) rather
  // than returning [] — an empty list here would let the next "Log session"
  // overwrite the day's whole history with just the new session.
  const snap = await getDocFresh(doc(db, "programs", can(name), "splits", splitId, "sessions", dayKey));
  return snap.exists() ? (snap.data().sessions || []) : [];
}

export async function fbSaveSessions(name, splitId, dayKey, sessions) {
  await setDoc(doc(db, "programs", can(name), "splits", splitId, "sessions", dayKey), { sessions });
}

// ── Drafts ────────────────────────────────────────────────────────────────────

// Throws on failure: returning an empty draft for a failed read let the
// next autosave overwrite the real in-progress workout with a blank one.
export async function fbLoadDraft(name, splitId, dayKey) {
  const snap = await withTimeout(getDoc(doc(db, "programs", can(name), "splits", splitId, "drafts", dayKey)), 10000);
  if (!snap.exists()) return { draft: {}, savedAt: null };
  return { draft: snap.data().draft || {}, savedAt: snap.data().savedAt || null };
}

export async function fbSaveDraft(name, splitId, dayKey, draft) {
  await setDoc(doc(db, "programs", can(name), "splits", splitId, "drafts", dayKey), { draft, savedAt: Date.now() });
}

export async function fbClearDraft(name, splitId, dayKey) {
  await setDoc(doc(db, "programs", can(name), "splits", splitId, "drafts", dayKey), { draft: {}, savedAt: null });
}

// ── Push Split to Friend — live link, not a one-time copy ────────────────────

// Does this name belong to anyone? A registered username, a profile doc,
// or any splits at all. Sharing to a typo used to "succeed" into a brand
// new empty account nobody would ever open.
export async function fbUserExists(name) {
  const c = can(name);
  const [userSnap, metaSnap, splitsSnap] = await Promise.all([
    withTimeout(getDoc(doc(db, "usernames", c.toLowerCase())), 10000),
    withTimeout(getDoc(doc(db, "programs", c)), 10000),
    withTimeout(getDocs(collection(db, "programs", c, "splits")), 10000),
  ]);
  return userSnap.exists() || metaSnap.exists() || !splitsSnap.empty;
}

export async function fbPushSplitToUser(ownerName, targetName, split) {
  const c = can(targetName);
  const owner = can(ownerName);
  const problem = nameProblem(targetName);
  if (problem) throw new Error(problem);
  if (c.toLowerCase() === owner.toLowerCase()) throw new Error("That's your own name — pick who to share with.");
  if (!(await fbUserExists(c))) {
    throw new Error(`No Stack user named "${c}" yet. Check the spelling — they need to have opened Stack with that exact name first.`);
  }
  const existingSnap = await withTimeout(getDocs(collection(db, "programs", c, "splits")), 10000);
  const existing = existingSnap.docs.map(d => ({ id: d.id, ...d.data() }));
  // Only ever update in place a copy that is already live-linked to this
  // exact split. A same-named split of their own (or an offloaded copy)
  // is theirs — sharing must never clobber it; they get a second copy.
  const linked = existing.find(s => s.sharedFrom?.owner === owner && s.sharedFrom?.splitId === split.id);
  const targetId = linked ? linked.id : newSplitId();
  const { sharedWith, ...content } = copy(split);
  const target = { ...content, id: targetId, sharedFrom: { owner, splitId: split.id } };
  await setDoc(doc(db, "programs", c, "splits", targetId), target);
  // Remember who it's shared with on the owner's copy (for the list/revoke UI).
  await setDoc(doc(db, "programs", owner, "splits", split.id), { sharedWith: arrayUnion(c) }, { merge: true });
  return c;
}

// Break the live link for one recipient: they keep their last synced copy
// as an independent split, future edits stop flowing to them.
export async function fbRevokeShare(ownerName, split, targetName) {
  const owner = can(ownerName), c = can(targetName);
  const snap = await withTimeout(getDocs(collection(db, "programs", c, "splits")), 10000);
  const linked = snap.docs.filter(d => d.data().sharedFrom?.owner === owner && d.data().sharedFrom?.splitId === split.id);
  for (const d of linked) {
    await setDoc(d.ref, { sharedFrom: null, offloadedFrom: { owner, splitId: split.id } }, { merge: true });
  }
  await setDoc(doc(db, "programs", owner, "splits", split.id), { sharedWith: arrayRemove(c) }, { merge: true });
  return linked.length;
}

// Fetches the owner's split fresh from the server — used to overlay a shared
// split's content on load so edits propagate to anyone it was shared with.
// Returns null ONLY when the split is really gone; throws on a failed read
// so a connection hiccup doesn't permanently offload a live link.
export async function fbLoadSplitFresh(ownerName, splitId) {
  const snap = await getDocFresh(doc(db, "programs", can(ownerName), "splits", splitId));
  return snap.exists() ? normalizeSplit(snap.id, snap.data()) : null;
}

// Detaches a shared split into a fully independent copy — no more overlay-on-load.
// Leaves a permanent offloadedFrom marker so a future re-share knows this was
// a deliberate detach and won't silently relink over the recipient's edits.
export async function fbOffloadSplit(name, splitId) {
  const ref = doc(db, "programs", can(name), "splits", splitId);
  const snap = await withTimeout(getDoc(ref), 10000);
  if (!snap.exists()) throw new Error("That split no longer exists.");
  const prevSharedFrom = snap.data().sharedFrom || null;
  await setDoc(ref, { sharedFrom: null, offloadedFrom: prevSharedFrom || true }, { merge: true });
}

// ── Community feed — one shared collection of logged-workout posts ──────────
//   community/{autoId} → { name, ts, date, split, day, rating, exercises: [
//     { name, sets: [{ w, r, bw, lvl }], pr } ] }
// Posted when a workout is logged, only for people who opted in (Settings →
// Community; new accounts start private). Going private deletes your posts.

export async function fbPostCommunity(post) {
  try { await addDoc(collection(db, "community"), { ...post, name: can(post.name) }); } catch(e) { console.error("fbPostCommunity:", e); }
}

// Throws on failure so the feed can show an error + retry instead of a
// misleading "no workouts yet" (and never hangs without a timeout).
export async function fbLoadCommunity(max = 60) {
  const snap = await withTimeout(getDocs(query(collection(db, "community"), orderBy("ts", "desc"), limit(max))), 12000);
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

export async function fbDeleteCommunityPostsBy(name) {
  const snap = await withTimeout(getDocs(query(collection(db, "community"), where("name", "==", can(name)))), 12000);
  await Promise.all(snap.docs.map(d => deleteDoc(d.ref)));
}

// ── Username registry (optional, for future features) ─────────────────────────

export async function fbRegisterUsername(uid, name) {
  try { await setDoc(doc(db, "usernames", can(name).toLowerCase()), { uid, name: can(name) }); } catch(e) { console.error(e); }
}
