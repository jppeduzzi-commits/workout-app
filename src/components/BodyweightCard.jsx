import { useState } from "react";
import { inp, TODAY, fmtDate, parseDateStr } from "../constants";

// Settings card: your body weight, dated each time you update it. Used so
// pull-ups, dips and other added-weight lifts score body + added weight.
// Optional — without it those lifts are charted with no status.
export default function BodyweightCard({ bodyweights = [], onSave }) {
  const sorted = [...bodyweights].sort((a, b) => (parseDateStr(b.date)?.getTime() || 0) - (parseDateStr(a.date)?.getTime() || 0));
  const latest = sorted[0] || null;
  const [value, setValue] = useState("");
  const [editing, setEditing] = useState(!latest);
  const n = parseFloat(value);
  const valid = n >= 50 && n <= 700;

  const save = () => {
    if (!valid) return;
    const today = TODAY();
    // One value per day; a second save the same day replaces it.
    onSave([...bodyweights.filter(b => b.date !== today), { date: today, lbs: Math.round(n * 10) / 10 }]);
    setValue(""); setEditing(false);
  };

  return (
    <div style={{ background:"#fff", border:"1.5px solid #e8e8e8", borderRadius:12, padding:16, marginBottom:12 }}>
      <div style={{ fontSize:10, color:"#bbb", fontWeight:700, letterSpacing:"0.08em", textTransform:"uppercase", marginBottom:8 }}>Body weight</div>
      <div style={{ fontSize:11, color:"#bbb", marginBottom:10, lineHeight:1.5 }}>
        Optional. Lets pull-ups, dips and other added-weight lifts count your body + the added weight, so they get a progress status. Update it whenever it changes.
      </div>
      {latest && !editing && (
        <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between" }}>
          <div>
            <div style={{ fontSize:20, fontWeight:900, color:"#0a0a0a" }}>{latest.lbs} lbs</div>
            <div style={{ fontSize:11, color:"#aaa" }}>since {fmtDate(latest.date) || latest.date}</div>
          </div>
          <button onClick={() => setEditing(true)} style={{ background:"none", border:"1.5px solid #e8e8e8", borderRadius:8, color:"#888", fontSize:12, fontFamily:"inherit", fontWeight:600, padding:"5px 11px", cursor:"pointer" }}>Update</button>
        </div>
      )}
      {editing && (
        <div style={{ display:"flex", gap:8 }}>
          <input type="number" inputMode="decimal" value={value} onChange={e => setValue(e.target.value)} onKeyDown={e => e.key === "Enter" && save()}
            placeholder={latest ? `${latest.lbs}` : "e.g. 185"} style={{ ...inp, flex:1, fontSize:14 }} />
          <span style={{ alignSelf:"center", fontSize:12, color:"#888" }}>lbs</span>
          <button onClick={save} disabled={!valid} style={{ padding:"7px 14px", background:valid ? "#0a0a0a" : "#e8e8e8", color:"#fff", border:"none", borderRadius:8, fontFamily:"inherit", fontSize:13, fontWeight:700, cursor:valid ? "pointer" : "default" }}>Save</button>
          {latest && <button onClick={() => { setEditing(false); setValue(""); }} style={{ padding:"7px 10px", background:"none", border:"1.5px solid #e8e8e8", borderRadius:8, color:"#bbb", fontFamily:"inherit", fontSize:13, cursor:"pointer" }}>✕</button>}
        </div>
      )}
      {sorted.length > 1 && (
        <div style={{ fontSize:10, color:"#bbb", marginTop:8 }}>
          Earlier: {sorted.slice(1, 4).map(b => `${b.lbs} (${b.date})`).join(" · ")}
        </div>
      )}
    </div>
  );
}
