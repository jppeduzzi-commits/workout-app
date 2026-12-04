import { STATUS_BAND, BW_STATUS_REPS, ZONE_LABELS, loadText, positionText, phaseInfo, MIN_SESSIONS } from "../progress";
import { fmtDate } from "../constants";
import { bwLevel } from "../utils";

// "hard+20" → "Hard +20 lbs"; "unlabeled" → "no level".
const keyText = key => {
  const [lvl, added] = String(key || "").split("+");
  return `${bwLevel(lvl)?.name || "no level"}${added ? ` +${added} lbs` : ""}`;
};
import { ratingLabel } from "../ratings";

// "Show me the numbers" behind a progress status: what's tracked, the latest
// session, the 3 sessions it's compared with, and any session notes.
const when = d => fmtDate(d) || d;
const setText = (status, p) => status.kind === "weighted"
  ? `${loadText(p.set)} @ RIR ${p.set.rir}${p.set.estimated ? " (est.)" : ""}`
  : `${p.set.reps} reps`;
const valueText = (status, p) => status.kind === "weighted" ? `${Math.round(p.value)}` : `${p.value} reps`;

export default function StatusDetails({ status }) {
  if (!status) return null;
  const weighted = status.kind === "weighted";
  const change = weighted
    ? `${status.pct >= 0 ? "+" : ""}${(Math.round(status.pct * 1000) / 10)}%`
    : `${status.diff >= 0 ? "+" : ""}${Math.round(status.diff * 10) / 10} reps`;
  const band = weighted ? `±${STATUS_BAND * 100}%` : `±${BW_STATUS_REPS} rep`;
  const verdict = {
    up: "above the band, so Stronger.",
    hold: status.phaseNote === "maintaining" ? "within ±5% while maintaining, so Holding." : "inside the band, so Holding.",
    dip: "below the band for one session, so a Dip (not a trend yet).",
    down: "below the band, and the session before was too, so Down.",
    explained: status.latestPoint?.phase === "deload" && !(status.latestPoint?.rating <= 2)
      ? "a deload session, so it doesn't count as a Dip or Down."
      : "below the band, but you rated it a rough one, so it doesn't count as a Dip or Down.",
    expected: "a small drop, within what's expected while cutting (to −5%), so it isn't flagged.",
  }[status.dir];
  const row = (p, strong) => (
    <div key={p.date} style={{ marginTop:4 }}>
      <div style={{ display:"flex", justifyContent:"space-between", gap:8, fontSize:11, color:"#333", fontWeight:strong ? 800 : 500 }}>
        <span>{when(p.date)}{p.dayKey ? ` · ${p.dayKey}` : ""} · {setText(status, p)}{p.rating ? ` · ${p.rating}/5 ${ratingLabel(p.rating)}` : ""}</span>
        <span>{valueText(status, p)}</span>
      </div>
      {p.notes.map((n, i) => <div key={i} style={{ fontSize:10, color:"#777", fontStyle:"italic" }}>Note: "{n}"</div>)}
    </div>
  );

  return (
    <div style={{ background:"#f8f8f7", border:"1px solid #ececea", borderRadius:8, padding:"9px 11px", textAlign:"left" }}>
      <div style={{ fontSize:11, color:"#555", lineHeight:1.45, marginBottom:6 }}>
        {weighted
          ? <>Tracks your <strong>best set each session</strong>, turned into one comparable score: weight × (1 + (reps + RIR) ÷ 30).</>
          : <>Tracks your <strong>best reps each session</strong> at the same level and added weight ({keyText(status.level)}).</>}
      </div>
      <div style={{ fontSize:10, fontWeight:800, color:"#999", letterSpacing:"0.06em" }}>LATEST SESSION</div>
      {row(status.latestPoint, true)}
      {status.dir === "building" ? (
        <div style={{ fontSize:11, color:"#333", marginTop:8, lineHeight:1.45 }}>
          <strong>Building a baseline ({status.buildingCount} of {MIN_SESSIONS}).</strong> This was your {status.position || "lift"} — it's only compared with other sessions where it was the {status.position || "same position"}, and there aren't {MIN_SESSIONS} of those yet. New split or new order? This fills in as you log.
          {status.basePoints.map(p => row(p, false))}
        </div>
      ) : <>
      <div style={{ fontSize:10, fontWeight:800, color:"#999", letterSpacing:"0.06em", marginTop:8 }}>COMPARED WITH THE MIDDLE OF THESE 3{status.position ? ` — EACH ALSO YOUR ${status.position.toUpperCase()}` : ""}</div>
      <div style={{ fontSize:9, color:"#aaa" }}>Sessions you rated 1–2 are skipped here.</div>
      {status.basePoints.map(p => row(p, false))}
      <div style={{ fontSize:11, color:"#333", marginTop:8, lineHeight:1.45 }}>
        Middle value {weighted ? Math.round(status.base) : `${status.base} reps`} → latest is <strong>{change}</strong>, {verdict}
        {" "}Band is {band}.
      </div>
      {status.baselinePhases?.length > 0 && (
        <div style={{ fontSize:10, color:"#7c3aed", marginTop:4 }}>
          The sessions compared with were during your {status.baselinePhases.map(ph => phaseInfo(ph)?.label.toLowerCase() || ph).join(" / ")} phase{status.latestPhase ? `; this one was during your ${phaseInfo(status.latestPhase)?.label.toLowerCase()}` : ""}.
        </div>
      )}
      </>}
      {weighted && status.latestPoint.set.zone && (
        <div style={{ fontSize:10, color:"#999", marginTop:4 }}>Latest is a "{ZONE_LABELS[status.latestPoint.set.zone]}" number — compare it only within this exercise.</div>
      )}
    </div>
  );
}
