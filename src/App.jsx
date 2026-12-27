import useStableTyping from "./useStableTyping";
import { useState, useEffect, useRef } from "react";
import { auth } from "./firebase";
import { signInAnonymously, onAuthStateChanged } from "firebase/auth";
import { newSplitId, slugify, titleCase } from "./constants";
import { nameSimilarity } from "./utils";
import { classifyExerciseRaw, findDuplicateExerciseGroups } from "./ai";
import {
  fbLoadSplitsForUser, fbSaveUserMeta,
  fbSaveSplit, fbDeleteSplit,
  fbPushSplitToUser, fbRegisterUsername,
  fbMigrateExerciseCatalog, fbLoadExerciseCatalog, fbSaveExercise, fbSetExerciseLog, fbDeleteExercise,
  fbLoadSplitFresh, fbOffloadSplit,
  fbLoadExerciseDatabase, fbUpsertExerciseDatabaseEntry, fbDeleteCommunityPostsBy,
  fbRevokeShare, canonicalName, nameProblem,
} from "./db";
import { BUILTIN_EXERCISES } from "./exerciseLibrary";
import CommunityScreen from "./components/CommunityScreen";
import OnboardScreen from "./components/OnboardScreen";
import HomeScreen from "./components/HomeScreen";
import SettingsScreen from "./components/SettingsScreen";
import DaySelectScreen from "./components/DaySelectScreen";
import PerformanceScreen from "./components/PerformanceScreen";
import EditorScreen from "./components/EditorScreen";
import WorkoutScreen from "./components/WorkoutScreen";

const font = <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Barlow:wght@400;600;700;800;900&display=swap" />;
const LS_NAME = "stack_user_name";
const can = canonicalName;

export default function App() {
  useStableTyping();
  const [screen, setScreen]               = useState("loading");
  const [userName, setUserName]           = useState(null);
  const [splits, setSplits]               = useState([]);
  const [activeSplitId, setActiveSplitId] = useState(null);
  const [settings, setSettings]           = useState({ effortScale: "rir", autoLog: true, bodyweights: [], phasesOn: false, phases: [], communityOn: false, communityNoticeSeen: false });
  const [loadingSplits, setLoadingSplits] = useState(false);
  const [activeDay, setActiveDay]         = useState(null);
  const [exerciseCatalog, setExerciseCatalog] = useState([]);
  const [exerciseDatabase, setExerciseDatabase] = useState([]); // shared across every user, not per-account
  const [sharedNotice, setSharedNotice] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [saveError, setSaveError] = useState(null);
  // Latest catalog/splits for sequential operations (merging several
  // duplicate groups in a row must not work from a stale snapshot).
  const catalogRef = useRef([]);
  const splitsRef = useRef([]);
  useEffect(() => { catalogRef.current = exerciseCatalog; }, [exerciseCatalog]);
  useEffect(() => { splitsRef.current = splits; }, [splits]);
  const reportSaveError = (what) => (e) => {
    console.error(what, e);
    setSaveError(`${what} didn't save — check your connection and try again. Nothing was overwritten.`);
    setTimeout(() => setSaveError(null), 8000);
  };

  // Load the shared exercise database once at boot — it isn't scoped to
  // whichever user is signed in, so it doesn't belong in the per-name load.
  useEffect(() => { fbLoadExerciseDatabase().then(setExerciseDatabase); }, []);

  const activeSplit   = splits.find(s => s.id === activeSplitId) || splits[0] || null;
  const activeProgram = activeSplit?.program || {};
  const activeDays    = activeSplit?.days || [];

  // Autocomplete source for exercise-name fields: your own catalog plus
  // every name/alias anyone's ever had classified, shared across all users.
  const exerciseNameOptions = [...new Set([
    ...exerciseCatalog.map(e => e.name),
    ...exerciseDatabase.flatMap(e => [e.name, ...(e.aliases || [])]),
    ...BUILTIN_EXERCISES,
  ].filter(Boolean))];

  // Shared splits are a live link, not a one-time copy — on every load, pull the
  // owner's current content and overlay it. Recipient's own sessions/drafts
  // (keyed under their own splitId) are never touched by this.
  const overlaySharedSplits = async (name, splitsList) => {
    const shared = splitsList.filter(s => s.sharedFrom);
    if (shared.length === 0) return splitsList;
    const fetched = await Promise.all(shared.map(s => fbLoadSplitFresh(s.sharedFrom.owner, s.sharedFrom.splitId)
      .then(fresh => ({ s, fresh }))
      .catch(() => ({ s, fresh: undefined })))); // undefined = couldn't check; keep the link
    let next = splitsList;
    const notices = [];
    for (const { s, fresh } of fetched) {
      if (fresh === undefined) continue;
      if (!fresh) {
        await fbOffloadSplit(name, s.id).catch(() => {});
        notices.push(`"${s.name}" is no longer shared — showing your last synced copy.`);
        next = next.map(x => x.id === s.id ? { ...x, sharedFrom: null } : x);
        continue;
      }
      const merged = { ...s, name: fresh.name, days: fresh.days, program: fresh.program };
      if (JSON.stringify(merged) !== JSON.stringify(s)) {
        await fbSaveSplit(name, merged).catch(() => {});
        next = next.map(x => x.id === s.id ? merged : x);
      }
    }
    if (notices.length > 0) setSharedNotice(notices.join(" "));
    return next;
  };

  // A failed catalog read keeps the catalog we already have (null ≠ empty).
  const refreshCatalog = (name) => fbLoadExerciseCatalog(name).then(catalog => {
    if (catalog === null) return catalogRef.current;
    setExerciseCatalog(catalog); catalogRef.current = catalog; return catalog;
  });

  // Looks a name up in the shared exercise database (by canonical name or
  // any known alias, case-insensitive) — instant and free, no AI call.
  const lookupSharedDb = (name) => {
    const q = (name || "").trim().toLowerCase();
    if (!q) return null;
    return exerciseDatabase.find(e => (e.name || "").toLowerCase() === q || (e.aliases || []).some(a => (a || "").toLowerCase() === q)) || null;
  };

  // Records a name against a shared-database entry (creating it if this is
  // the first time anyone's seen this exercise) — fire-and-forget to
  // Firestore, with a matching optimistic local update so this session's
  // own lookups/autocomplete see it immediately too.
  const rememberInSharedDb = (slug, canonicalName, muscleGroup, alias) => {
    fbUpsertExerciseDatabaseEntry(slug, canonicalName, muscleGroup, alias);
    setExerciseDatabase(prev => {
      const i = prev.findIndex(e => e.id === slug);
      if (i === -1) return [...prev, { id: slug, name: canonicalName, muscleGroup, aliases: [alias] }];
      const aliases = prev[i].aliases || [];
      if (aliases.includes(alias)) return prev;
      const next = [...prev]; next[i] = { ...next[i], aliases: [...aliases, alias] }; return next;
    });
  };

  // Asks for a muscle group + possible duplicate match against the user's
  // own catalog, resolving a returned duplicate name back to the actual
  // catalog entry (by its deterministic slug id) so callers get the same
  // shape findExerciseCandidates returns. Checks the shared exercise
  // database first — if any user has ever seen this name before, it's
  // instant and free; the AI only gets called for genuinely new names, and
  // whatever it learns gets taught back to the shared database for next
  // time. Resilient: any AI failure just yields nulls, so callers fall back
  // to the local keyword heuristic rather than blocking on the call.
  const classifyNewExercise = async (name) => {
    const dbMatch = lookupSharedDb(name);
    if (dbMatch) {
      const q = name.trim().toLowerCase();
      const duplicateEntry = exerciseCatalog.find(e =>
        e.name && e.name.toLowerCase() !== q && ((dbMatch.aliases || []).some(a => a.toLowerCase() === e.name.toLowerCase()) || e.name.toLowerCase() === dbMatch.name.toLowerCase())
      ) || null;
      return { muscleGroup: dbMatch.muscleGroup, duplicateEntry };
    }
    const result = await classifyExerciseRaw(name, exerciseCatalog.map(e => e.name).filter(Boolean));
    if (!result) return { muscleGroup: null, duplicateEntry: null };
    const duplicateEntry = result.duplicateOf ? (exerciseCatalog.find(e => e.id === slugify(result.duplicateOf)) || null) : null;
    if (result.muscleGroup) {
      const canonicalName = result.duplicateOf || name;
      rememberInSharedDb(slugify(canonicalName), canonicalName, result.muscleGroup, name);
    }
    return { muscleGroup: result.muscleGroup || null, duplicateEntry };
  };

  // Backfill pass over existing exercises that predate AI classification —
  // only touches entries still missing a muscleGroup (never overwrites a
  // manual correction), and runs in the background without blocking load.
  // Deliberately NOT gated by a permanent "ran once" flag: a per-exercise
  // failure (API down, no credit yet, etc.) should retry on the next load
  // rather than being marked done forever after a single failed attempt —
  // once an exercise actually gets a muscleGroup, the check above skips it,
  // so this is naturally self-limiting without needing an account-level gate.
  const backfillMuscleGroups = async (name, catalog) => {
    const names = catalog.map(e => e.name).filter(Boolean);
    for (const entry of catalog) {
      if (entry.muscleGroup || !entry.name) continue;
      const dbMatch = lookupSharedDb(entry.name);
      if (dbMatch) {
        await fbSaveExercise(name, { id: entry.id, muscleGroup: dbMatch.muscleGroup }).catch(() => {});
        setExerciseCatalog(prev => prev.map(e => e.id === entry.id ? { ...e, muscleGroup: dbMatch.muscleGroup } : e));
        continue;
      }
      const result = await classifyExerciseRaw(entry.name, names.filter(n => n !== entry.name));
      if (!result?.muscleGroup) continue;
      await fbSaveExercise(name, { id: entry.id, muscleGroup: result.muscleGroup }).catch(() => {});
      setExerciseCatalog(prev => prev.map(e => e.id === entry.id ? { ...e, muscleGroup: result.muscleGroup } : e));
      rememberInSharedDb(entry.id, entry.name, result.muscleGroup, entry.name);
    }
  };

  // Every exercise in your programs needs an entry in your exercise list.
  // A split pushed from a friend (or copied before the list existed) brings
  // exercise ids but not the entries, so logging used to create history
  // documents with no name or type — which broke "last time", the PR board
  // and the workout screen. This fills in only what's missing (name, type,
  // muscle group) from the program; logged history is never touched.
  const ensureCatalogEntries = async (name, splitList, catalog) => {
    const byId = Object.fromEntries((catalog || []).map(e => [e.id || e._id, e]));
    const fixes = {};
    (splitList || []).forEach(sp => Object.values(sp.program || {}).forEach(day => (day?.exercises || []).forEach(slot => {
      const id = slot.exerciseId;
      if (!id || fixes[id] || slot.isSuperset) return;
      const cur = byId[id];
      if (cur?.name) return;
      fixes[id] = {
        id, name: titleCase(slot.name || id.replace(/-/g, " ")),
        trackingType: cur?.trackingType || slot.trackingType || "reps",
        exType: cur?.exType || slot.exType || "compound",
        ...(cur?.muscleGroup || slot.muscleGroup ? { muscleGroup: cur?.muscleGroup || slot.muscleGroup } : {}),
        createdAt: cur?.createdAt || Date.now(),
      };
    })));
    const list = Object.values(fixes);
    for (const f of list) await fbSaveExercise(name, f).catch(() => {});
    return list.length > 0;
  };

  const loadSplits = async (name) => {
    setLoadingSplits(true);
    try {
      const { splits: s, activeSplitId: id, settings: st, isNew } = await fbLoadSplitsForUser(name);
      setLoadError(false);
      // Show splits immediately — shared-split overlay, catalog migration and
      // backfill run in the background and must never gate the workout screen
      // (a hung Firestore read there used to leave "Loading..." up forever).
      setSplits(s); splitsRef.current = s;
      setActiveSplitId(id);
      if (st) setSettings(st);
      else if (isNew) {
        // Brand-new account: community is opt-in. Persist the choice now so
        // a later load (once splits exist) can't flip it on by default.
        const fresh = { effortScale: "rir", autoLog: true, bodyweights: [], phasesOn: false, phases: [], communityOn: false, communityNoticeSeen: true };
        setSettings(fresh);
        fbSaveUserMeta(name, { communityOn: false, communityNoticeSeen: true }).catch(() => {});
      }
      setLoadingSplits(false);
      const overlaid = await overlaySharedSplits(name, s).catch(() => s);
      if (overlaid !== s) { setSplits(overlaid); splitsRef.current = overlaid; }
      if (overlaid.length > 0) await fbMigrateExerciseCatalog(name, overlaid);
      let catalog = await refreshCatalog(name);
      if (await ensureCatalogEntries(name, overlaid, catalog)) catalog = await refreshCatalog(name);
      if (catalog.some(e => !e.muscleGroup)) backfillMuscleGroups(name, catalog);
    } catch (e) {
      // A failed load is NOT an empty account — say so and offer retry
      // instead of showing "no splits" over data that's really there.
      console.error("loadSplits:", e);
      setLoadingSplits(false);
      setLoadError(true);
    }
  };

  // Resolves a raw exercise name against the catalog: exact-normalized match
  // resolves silently, otherwise the caller shows a DuplicateExerciseModal with
  // candidates and decides merge/new/as-typed — this function never auto-decides.
  const findExerciseCandidates = (rawName) => {
    const id = slugify(rawName);
    const exact = exerciseCatalog.find(e => e.id === id);
    if (exact) return { exact, candidates: [] };
    const name = titleCase(rawName);
    const candidates = exerciseCatalog
      .map(e => ({ entry: e, score: nameSimilarity(name, e.name) }))
      .filter(c => c.score >= 0.6)
      .sort((a, b) => b.score - a.score)
      .slice(0, 5)
      .map(c => c.entry);
    return { exact: null, candidates };
  };

  const handleSaveExercise = async (exercise) => {
    await fbSaveExercise(userName, exercise).catch(reportSaveError("That exercise"));
    setExerciseCatalog(prev => {
      const i = prev.findIndex(e => e.id === exercise.id);
      if (i === -1) return [...prev, exercise];
      // Merge, don't replace — callers only ever pass the few fields they're
      // editing (name/type/muscle group/etc.), and a full replace would wipe
      // the entry's log and subCounts out of local state until next reload.
      const next = [...prev]; next[i] = { ...prev[i], ...exercise }; return next;
    });
  };

  // Corrects one exercise's global log in place — used when editing the most
  // recently logged session, where the old (now-wrong) entry needs replacing
  // rather than a new one appended.
  const handleCorrectExerciseLog = async (exerciseId, log) => {
    await fbSetExerciseLog(userName, exerciseId, log); // throws — caller keeps the edit open
    setExerciseCatalog(prev => prev.map(e => e.id === exerciseId ? { ...e, log } : e));
  };

  // Folds one or more duplicate exercise entries (same movement, typed
  // differently — "Inverted Row" / "Inverted Rows") into a single surviving
  // entry: combines their logged history and sub-usage counts, repoints
  // every program slot and every other exercise's subCounts that referenced
  // a duplicate, then deletes the duplicates. The split/catalog edits land
  // together so a failure partway through never leaves slots pointing at an
  // exerciseId that's about to stop existing.
  const handleMergeExercises = async (primaryId, duplicateIds) => {
    const catalogNow = catalogRef.current;
    const splitsNow = splitsRef.current;
    const primary = catalogNow.find(e => e.id === primaryId);
    const duplicates = duplicateIds.map(id => catalogNow.find(e => e.id === id)).filter(Boolean);
    if (!primary || duplicates.length === 0) return;

    // A confirmed merge is a strong, human-verified signal — teach the
    // shared database this permanently, same as a fresh AI classification
    // would, so nobody else (or future-you) ever has to re-ask about it.
    duplicates.forEach(d => rememberInSharedDb(primaryId, primary.name, primary.muscleGroup || d.muscleGroup, d.name));

    // Deduped so re-running a merge after a partial failure can't double history.
    const seenLog = new Set();
    const mergedLog = [...(primary.log || []), ...duplicates.flatMap(d => d.log || [])]
      .filter(le => { const k = JSON.stringify(le); if (seenLog.has(k)) return false; seenLog.add(k); return true; });
    const mergedSubCounts = { ...(primary.subCounts || {}) };
    duplicates.forEach(d => Object.entries(d.subCounts || {}).forEach(([id, count]) => {
      mergedSubCounts[id] = (mergedSubCounts[id] || 0) + count;
    }));
    delete mergedSubCounts[primaryId]; // in case a duplicate had somehow recorded the primary as its own sub

    // Any other exercise that recorded a duplicate as a frequent sub needs
    // that count redirected to the primary instead.
    const subRedirects = [];
    catalogNow.forEach(e => {
      if (e.id === primaryId || duplicateIds.includes(e.id)) return;
      const sc = e.subCounts || {};
      if (!duplicateIds.some(id => sc[id])) return;
      const next = { ...sc };
      duplicateIds.forEach(id => { if (next[id]) { next[primaryId] = (next[primaryId] || 0) + next[id]; delete next[id]; } });
      subRedirects.push({ id: e.id, subCounts: next });
    });

    // Repoint every program slot across every split that pointed at a
    // duplicate, so future logging goes to the merged entry.
    const updatedSplits = splitsNow.map(split => {
      let changed = false;
      const program = { ...split.program };
      Object.keys(program).forEach(dayKey => {
        const exs = (program[dayKey]?.exercises || []).map(slot => {
          if (!duplicateIds.includes(slot.exerciseId)) return slot;
          changed = true;
          return { ...slot, exerciseId: primaryId };
        });
        program[dayKey] = { ...program[dayKey], exercises: exs };
      });
      return changed ? { ...split, program } : split;
    });

    await fbSaveExercise(userName, { id: primaryId, log: mergedLog, subCounts: mergedSubCounts });
    for (const r of subRedirects) await fbSaveExercise(userName, { id: r.id, subCounts: r.subCounts });
    for (const split of updatedSplits) {
      const original = splitsNow.find(s => s.id === split.id);
      if (split !== original) await fbSaveSplit(userName, split);
    }
    for (const id of duplicateIds) await fbDeleteExercise(userName, id);

    setSplits(updatedSplits); splitsRef.current = updatedSplits;
    setExerciseCatalog(prev => { const next = prev
      .filter(e => !duplicateIds.includes(e.id))
      .map(e => {
        if (e.id === primaryId) return { ...e, log: mergedLog, subCounts: mergedSubCounts };
        const redirect = subRedirects.find(r => r.id === e.id);
        return redirect ? { ...e, subCounts: redirect.subCounts } : e;
      }); catalogRef.current = next; return next; });
  };

  // Load splits + settings whenever we know the user's name
  useEffect(() => {
    if (!userName) return;
    loadSplits(userName);
  }, [userName]);

  const handleRefresh = () => { if (userName) loadSplits(userName); };

  // Auth: anonymous Firebase auth just for Firestore security rules.
  // User identity comes from localStorage name, NOT from the Firebase UID.
  useEffect(() => {
    const cached = localStorage.getItem(LS_NAME);
    if (cached) {
      setUserName(can(cached));
      setScreen("home");
    }

    const unsub = onAuthStateChanged(auth, fbUser => {
      if (fbUser) {
        const name = localStorage.getItem(LS_NAME);
        if (name) fbRegisterUsername(fbUser.uid, name);
        if (!cached) setScreen(s => s === "loading" ? "onboard" : s);
      } else {
        signInAnonymously(auth);
      }
    });

    const timeout = setTimeout(() => setScreen(s => s === "loading" ? "onboard" : s), 5000);
    return () => { unsub(); clearTimeout(timeout); };
  }, []);

  const handleOnboard = (name) => {
    if (nameProblem(name)) return;
    const c = can(name);
    localStorage.setItem(LS_NAME, c);
    setUserName(c);  // triggers split load effect, which migrates old data automatically
    setScreen("home");
  };

  const handleChangeName = (name) => {
    if (nameProblem(name)) return;
    const c = can(name);
    localStorage.setItem(LS_NAME, c);
    setUserName(c);
    setScreen("home");
  };

  const handleSwitchSplit = (splitId) => {
    setActiveSplitId(splitId);
    setActiveDay(null);
    fbSaveUserMeta(userName, { activeSplitId: splitId }).catch(() => {});
  };

  const handleCreateSplit = (name) => {
    const id = newSplitId();
    const s = { id, name, days: [], program: {}, createdAt: Date.now() };
    setSplits(prev => [...prev, s]);
    setActiveSplitId(id);
    setActiveDay(null);
    fbSaveSplit(userName, s).catch(reportSaveError("That split"));
    fbSaveUserMeta(userName, { activeSplitId: id }).catch(() => {});
  };

  const handleSaveSplit = async (updatedSplit) => {
    await fbSaveSplit(userName, updatedSplit); // throws — editor shows the failure
    setSplits(prev => { const next = prev.map(s => s.id === updatedSplit.id ? updatedSplit : s); splitsRef.current = next; return next; });
  };

  // Permanently adds an exercise (built via AddModal mid-session) onto a day's
  // program going forward — same effect as adding it in the split editor,
  // just triggered from the workout screen instead.
  const handleAddExerciseToDay = async (dayKey, slot) => {
    if (!activeSplit) return;
    const day = activeSplit.program[dayKey] || { exercises: [] };
    const updated = { ...activeSplit, program: { ...activeSplit.program, [dayKey]: { ...day, exercises: [...(day.exercises || []), slot] } } };
    await handleSaveSplit(updated);
  };

  // Saves a day's exercise order from a drag on the workout screen. `ids` is
  // the full on-screen order; exercises added just for today aren't in the
  // program, so they're skipped here.
  const handleReorderDay = async (dayKey, ids) => {
    if (!activeSplit) return;
    const day = activeSplit.program[dayKey];
    if (!day) return;
    const pos = id => { const i = ids.indexOf(id); return i < 0 ? Infinity : i; };
    const exercises = [...(day.exercises || [])].sort((a, b) => pos(a.id) - pos(b.id));
    await handleSaveSplit({ ...activeSplit, program: { ...activeSplit.program, [dayKey]: { ...day, exercises } } });
  };

  // Makes a substitution permanent: the substitute takes over the slot
  // (same position, sets, rep target and notes), so its own history becomes
  // "last time". The old exercise's history stays in the catalog untouched.
  const handleReplaceExercise = async (dayKey, slotId, sub) => {
    if (!activeSplit) return;
    const day = activeSplit.program[dayKey];
    if (!day) return;
    const cat = exerciseCatalog.find(e => e.id === sub.exerciseId);
    const exercises = (day.exercises || []).map(ex => ex.id !== slotId ? ex : {
      ...ex, exerciseId: sub.exerciseId, name: cat?.name || sub.name,
      muscleGroup: cat?.muscleGroup || ex.muscleGroup,
    });
    await handleSaveSplit({ ...activeSplit, program: { ...activeSplit.program, [dayKey]: { ...day, exercises } } });
  };

  const handleReorderDays = (newDays) => {
    if (!activeSplit) return;
    const updated = { ...activeSplit, days: newDays };
    setSplits(prev => prev.map(s => s.id === activeSplit.id ? updated : s));
    fbSaveSplit(userName, updated).catch(reportSaveError("That day order"));
  };

  const handleDeleteSplit = (splitId) => {
    const remaining = splits.filter(s => s.id !== splitId);
    const prevActive = activeSplitId;
    setSplits(remaining); splitsRef.current = remaining;
    if (activeSplitId === splitId) {
      const next = remaining[0]?.id || null;
      setActiveSplitId(next);
      fbSaveUserMeta(userName, { activeSplitId: next }).catch(() => {});
    }
    fbDeleteSplit(userName, splitId).catch(e => {
      // Put it back — a delete that didn't land must not look deleted.
      reportSaveError("That delete")(e);
      setSplits(splits); splitsRef.current = splits; setActiveSplitId(prevActive);
    });
  };

  const handleUpdateSetting = (key, val) => {
    const next = { ...settings, [key]: val };
    setSettings(next);
    fbSaveUserMeta(userName, { [key]: val }).catch(reportSaveError("That setting"));
    // Going private takes your workouts off the Community page.
    if (key === "communityOn" && val === false) {
      fbDeleteCommunityPostsBy(userName).catch(reportSaveError("Removing your community posts"));
    }
  };

  // Banner dismissal is kept on-device too, so it stays dismissed even if
  // the profile write hasn't landed / settings reload from a stale read.
  const noticeKey = userName ? `stack_community_notice_seen_${userName}` : null;
  const noticeSeenLocal = (() => { try { return noticeKey && localStorage.getItem(noticeKey) === "1"; } catch { return false; } })();
  const dismissCommunityNotice = () => {
    try { if (noticeKey) localStorage.setItem(noticeKey, "1"); } catch {}
    handleUpdateSetting("communityNoticeSeen", true);
  };

  const handlePushSplitToUser = async (targetName, split) => {
    const sharedTo = await fbPushSplitToUser(userName, targetName, split); // throws with a readable reason
    setSplits(prev => prev.map(s => s.id === split.id
      ? { ...s, sharedWith: [...new Set([...(s.sharedWith || []), sharedTo])] } : s));
    return sharedTo;
  };

  const handleRevokeShare = async (split, targetName) => {
    await fbRevokeShare(userName, split, targetName);
    setSplits(prev => prev.map(s => s.id === split.id
      ? { ...s, sharedWith: (s.sharedWith || []).filter(n => n !== targetName) } : s));
  };

  const handleOffloadSplit = async (splitId) => {
    await fbOffloadSplit(userName, splitId).catch(reportSaveError("Offloading that split"));
    setSplits(prev => prev.map(s => s.id === splitId ? { ...s, sharedFrom: null } : s));
  };

  const handleSignOut = () => {
    localStorage.removeItem(LS_NAME);
    window.location.reload();
  };

  if (screen === "loading") return (
    <div style={{ display:"flex", alignItems:"center", justifyContent:"center", height:"100dvh", fontFamily:"Barlow,sans-serif", background:"#f5f5f5" }}>
      {font}<div style={{ fontSize:48, fontWeight:900, color:"#0a0a0a", letterSpacing:"-0.04em" }}>STACK</div>
    </div>
  );

  if (screen === "onboard") return <OnboardScreen onSave={handleOnboard} />;

  if (screen === "home") return (
    <div style={{ height:"100dvh" }}>{font}
      <HomeScreen
        userName={userName}
        splits={splits}
        activeSplitId={activeSplitId}
        loadingSplits={loadingSplits}
        onSelectSplit={id => { handleSwitchSplit(id); setScreen("dayselect"); }}
        onCreateSplit={name => { handleCreateSplit(name); setScreen("dayselect"); }}
        onSettings={() => setScreen("settings")}
        onPerformance={() => setScreen("performance")}
        onCommunity={() => setScreen("community")}
        communityNotice={settings.communityOn === true && !settings.communityNoticeSeen && !noticeSeenLocal}
        onDismissCommunityNotice={dismissCommunityNotice}
        loadError={loadError}
        saveError={saveError}
        onDismissSaveError={() => setSaveError(null)}
        onDeleteSplit={handleDeleteSplit}
        onRefresh={handleRefresh}
        sharedNotice={sharedNotice}
        onDismissSharedNotice={() => setSharedNotice(null)}
      />
    </div>
  );

  if (screen === "settings") return (
    <div style={{ height:"100dvh" }}>{font}
      <SettingsScreen
        userName={userName}
        settings={settings}
        onUpdate={handleUpdateSetting}
        onBack={() => setScreen("home")}
        onChangeName={handleChangeName}
        onSignOut={handleSignOut}
        exerciseCatalog={exerciseCatalog}
        onFindDuplicateExercises={() => findDuplicateExerciseGroups(exerciseCatalog.map(e => e.name))}
        onMergeExercises={handleMergeExercises}
      />
    </div>
  );

  if (screen === "dayselect") return (
    <div style={{ height:"100dvh" }}>{font}
      <DaySelectScreen
        activeSplit={activeSplit}
        activeDays={activeDays}
        activeProgram={activeProgram}
        userName={userName}
        onSelectDay={dk => { setActiveDay(dk); setScreen("workout"); }}
        onEditor={() => setScreen("editor")}
        onReorderDays={handleReorderDays}
        onBack={() => setScreen("home")}
        onShareSplit={handlePushSplitToUser}
        onRevokeShare={handleRevokeShare}
        onOffloadSplit={handleOffloadSplit}
      />
    </div>
  );

  if (screen === "community") return (
    <div style={{ height:"100dvh" }}>{font}
      <CommunityScreen userName={userName} sharing={settings.communityOn === true}
        onBack={() => setScreen("home")} onOpenSettings={() => setScreen("settings")} />
    </div>
  );

  if (screen === "performance") return (
    <div style={{ height:"100dvh", display:"flex", flexDirection:"column" }}>{font}
      <PerformanceScreen
        userName={userName}
        splitId={activeSplit?.id || null}
        program={activeProgram}
        exerciseCatalog={exerciseCatalog}
        bodyweights={settings.bodyweights || []}
        phases={settings.phasesOn ? (settings.phases || []) : []}
        onBack={() => setScreen("home")}
      />
    </div>
  );

  if (screen === "editor") return (
    <div style={{ height:"100dvh", display:"flex", flexDirection:"column" }}>{font}
      <EditorScreen
        split={activeSplit}
        onSave={handleSaveSplit}
        onBack={() => setScreen("dayselect")}
        findExerciseCandidates={findExerciseCandidates}
        onSaveExercise={handleSaveExercise}
        classifyNewExercise={classifyNewExercise}
        exerciseNameOptions={exerciseNameOptions}
        defaultEffortScale={settings.effortScale}
      />
    </div>
  );

  return (
    <div style={{ height:"100dvh", display:"flex", flexDirection:"column" }}>{font}
      {loadingSplits ? (
        <div style={{ display:"flex", flexDirection:"column", gap:14, alignItems:"center", justifyContent:"center", height:"100dvh", fontFamily:"Barlow,sans-serif", color:"#bbb" }}>
          <div>Loading...</div>
          <button onClick={() => setScreen("dayselect")} style={{ background:"#0a0a0a", color:"#fff", border:"none", borderRadius:8, padding:"9px 18px", fontSize:13, fontWeight:700, cursor:"pointer", fontFamily:"inherit" }}>← Back</button>
        </div>
      ) : (
        <WorkoutScreen
          userName={userName}
          splitId={activeSplit?.id || null}
          program={activeProgram}
          days={activeDays}
          effortScale={settings.effortScale}
          autoLog={settings.autoLog}
          onBack={() => setScreen("dayselect")}
          initDay={activeDay}
          exerciseCatalog={exerciseCatalog}
          splits={splits}
          findExerciseCandidates={findExerciseCandidates}
          onSaveExercise={handleSaveExercise}
          onCorrectExerciseLog={handleCorrectExerciseLog}
          onRefreshCatalog={() => refreshCatalog(userName)}
          onAddExerciseToDay={handleAddExerciseToDay}
          onReorderDay={handleReorderDay}
          bodyweights={settings.bodyweights || []}
          phases={settings.phasesOn ? (settings.phases || []) : []}
          community={settings.communityOn === true}
          splitName={activeSplit?.name || null}
          onReplaceExercise={handleReplaceExercise}
          classifyNewExercise={classifyNewExercise}
          exerciseNameOptions={exerciseNameOptions}
        />
      )}
    </div>
  );
}
