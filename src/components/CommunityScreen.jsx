import { useEffect, useState } from "react";
import { fbLoadCommunity } from "../db";
import { ratingLabel } from "../ratings";
import { bwLevel } from "../utils";

// Community: the latest logged workouts from everyone who shares
// (Settings → Community). Tap a post to see the exercises, sets and PRs.
const ago = ts => {
  const m = Math.floor((Date.now() - ts) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return d === 1 ? "yesterday" : `${d} days ago`;
};
const setText = st => st.bw
  ? `${st.lvl ? bwLevel(st.lvl)?.short || "BW" : "BW"}${st.w ? ` +${st.w}` : ""} × ${st.r}`
  : `${st.w || "—"} × ${st.r}`;

export default function CommunityScreen({ userName, sharing, onBack, onOpenSettings }) {
  const [posts, setPosts] = useState(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [open, setOpen] = useState(null);
  const load = () => {
    setPosts(null); setLoadFailed(false);
    fbLoadCommunity().then(setPosts).catch(() => setLoadFailed(true));
  };
  useEffect(load, []);

  return (
    <div style={{ fontFamily:"Barlow,sans-serif", display:"flex", flexDirection:"column", height:"100dvh", background:"#f5f5f5" }}>
      <div style={{ display:"flex", alignItems:"center", gap:10, padding:"14px 16px", borderBottom:"1px solid #e8e8e8", background:"#fff", flexShrink:0 }}>
        <button onClick={onBack} style={{ background:"none", border:"none", color:"#bbb", fontSize:22, cursor:"pointer", padding:0 }}>←</button>
        <div style={{ flex:1 }}>
          <div style={{ fontSize:17, fontWeight:900, color:"#0a0a0a" }}>Community</div>
          <div style={{ fontSize:11, color:"#bbb" }}>Latest workouts from everyone sharing</div>
        </div>
        <button onClick={load} style={{ background:"none", border:"1.5px solid #e8e8e8", borderRadius:8, color:"#888", fontSize:12, fontWeight:700, padding:"5px 10px", cursor:"pointer", fontFamily:"inherit" }}>Refresh</button>
      </div>

      <div style={{ flex:1, minHeight:0, overflowY:"auto", padding:14 }}>
        <div style={{ fontSize:11, color:"#999", marginBottom:12, lineHeight:1.5 }}>
          {sharing
            ? <>You're sharing — your logged workouts show here. <button onClick={onOpenSettings} style={{ background:"none", border:"none", padding:0, color:"#2563eb", fontWeight:700, fontSize:11, cursor:"pointer", fontFamily:"inherit" }}>Go private in Settings</button></>
            : <>You're private — your workouts don't show here. <button onClick={onOpenSettings} style={{ background:"none", border:"none", padding:0, color:"#2563eb", fontWeight:700, fontSize:11, cursor:"pointer", fontFamily:"inherit" }}>Share in Settings</button></>}
        </div>

        {posts === null && !loadFailed && <div style={{ textAlign:"center", color:"#bbb", padding:40, fontSize:13 }}>Loading…</div>}
        {loadFailed && (
          <div style={{ textAlign:"center", padding:"50px 20px" }}>
            <div style={{ fontSize:13, color:"#888", marginBottom:14 }}>Couldn't load the community feed — check your connection.</div>
            <button onClick={load} style={{ background:"#0a0a0a", color:"#fff", border:"none", borderRadius:8, padding:"10px 22px", fontSize:13, fontWeight:700, cursor:"pointer", fontFamily:"inherit" }}>Retry</button>
          </div>
        )}
        {posts && posts.length === 0 && (
          <div style={{ textAlign:"center", color:"#bbb", padding:"50px 20px" }}>
            <div style={{ fontSize:32, marginBottom:8 }}>👥</div>
            <div style={{ fontSize:13 }}>{sharing ? "No workouts yet. Log one and it'll show up here." : "No shared workouts yet. You're private — turn on sharing in Settings if you want yours here."}</div>
          </div>
        )}

        {(posts || []).map(p => {
          const prs = (p.exercises || []).filter(x => x.pr).length;
          const isOpen = open === p.id;
          return (
            <div key={p.id} style={{ background:"#fff", border:"1.5px solid #e8e8e8", borderRadius:14, marginBottom:10, overflow:"hidden" }}>
              <button onClick={() => setOpen(isOpen ? null : p.id)} style={{ display:"block", width:"100%", padding:"12px 14px", background:"none", border:"none", textAlign:"left", cursor:"pointer", fontFamily:"inherit" }}>
                <div style={{ display:"flex", justifyContent:"space-between", gap:8 }}>
                  <div style={{ fontSize:14, color:"#0a0a0a" }}>
                    <strong>{p.name}</strong>{p.name === userName ? " (you)" : ""} completed <strong>{p.day}</strong>
                  </div>
                  <div style={{ fontSize:11, color:"#bbb", whiteSpace:"nowrap" }}>{p.ts ? ago(p.ts) : p.date}</div>
                </div>
                <div style={{ fontSize:11, color:"#999", marginTop:3 }}>
                  {[p.split, `${(p.exercises || []).length} exercise${(p.exercises || []).length === 1 ? "" : "s"}`,
                    p.rating ? `rated ${p.rating}/5 ${ratingLabel(p.rating)}` : null,
                    prs ? `🏆 ${prs} PR${prs === 1 ? "" : "s"}` : null].filter(Boolean).join(" · ")}
                </div>
              </button>
              {isOpen && (
                <div style={{ borderTop:"1px solid #f0f0f0", padding:"8px 14px 12px" }}>
                  {(p.exercises || []).map((x, i) => (
                    <div key={i} style={{ padding:"6px 0", borderBottom:i < p.exercises.length - 1 ? "1px solid #f6f6f6" : "none" }}>
                      <div style={{ display:"flex", alignItems:"center", gap:6 }}>
                        <span style={{ fontSize:13, fontWeight:800, color:"#0a0a0a" }}>{x.name}</span>
                        {x.pr && <span style={{ fontSize:9, fontWeight:800, color:"#16a34a", background:"#dcfce7", borderRadius:4, padding:"1px 5px" }}>PR</span>}
                        {x.rating && <span style={{ fontSize:10, color:"#999" }}>{x.rating}/5</span>}
                      </div>
                      <div style={{ fontSize:12, color:"#555", marginTop:2 }}>{(x.sets || []).map(setText).join("  ·  ")}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
