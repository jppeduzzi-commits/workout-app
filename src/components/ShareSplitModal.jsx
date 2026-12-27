import { useState } from "react";
import { inp } from "../constants";

// Share a split as a live copy. The recipient must already be a Stack user
// under that exact name — sharing to a typo now errors instead of saying
// "Sent!" into an account nobody will ever open. People it's already
// shared with are listed, with a way to break the link (they keep their
// last synced copy as their own).
export default function ShareSplitModal({ split, currentUser, onShare, onRevoke, onClose }) {
  const [targetUser, setTargetUser] = useState("");
  const [sharing, setSharing] = useState(false);
  const [done, setDone] = useState(null);
  const [error, setError] = useState(null);
  const [revoking, setRevoking] = useState(null);
  const sharedWith = split?.sharedWith || [];

  const handleShare = async () => {
    const t = targetUser.trim().replace(/\s+/g, " ");
    if (!t) return;
    if (t.toLowerCase() === String(currentUser || "").toLowerCase()) {
      setError("That's your own name — pick who to share with.");
      return;
    }
    setSharing(true); setError(null);
    try {
      const sharedTo = await onShare(split, t);
      setDone(sharedTo || t);
      setTimeout(onClose, 1600);
    } catch (e) {
      setError(e?.message || "Couldn't share — check your connection and try again.");
      setSharing(false);
    }
  };

  const handleRevoke = async (name) => {
    if (revoking !== name) { setRevoking(name); return; }
    try {
      await onRevoke?.(split, name);
      setRevoking(null);
    } catch (e) {
      setError(e?.message || "Couldn't revoke — check your connection and try again.");
      setRevoking(null);
    }
  };

  return (
    <div onClick={onClose} style={{ position:"fixed", inset:0, background:"rgba(0,0,0,0.5)", zIndex:200, display:"flex", alignItems:"flex-end" }}>
      <div onClick={e=>e.stopPropagation()} style={{ width:"100%", background:"#fff", borderRadius:"18px 18px 0 0", padding:"24px 20px 40px", fontFamily:"Barlow,sans-serif" }}>
        <div style={{ fontSize:17, fontWeight:900, color:"#0a0a0a", marginBottom:6 }}>Share split</div>
        <div style={{ fontSize:12, color:"#888", marginBottom:16, lineHeight:1.5 }}>
          <strong>"{split?.name}"</strong> will be shared as a live copy — edits you make afterward keep it updated for them on their next refresh. They can offload it to break the link and make it fully their own.
        </div>
        {sharedWith.length > 0 && (
          <div style={{ marginBottom:16 }}>
            <div style={{ fontSize:10, fontWeight:800, color:"#aaa", letterSpacing:"0.08em", marginBottom:6 }}>SHARED WITH</div>
            {sharedWith.map(name => (
              <div key={name} style={{ display:"flex", alignItems:"center", justifyContent:"space-between", padding:"8px 10px", background:"#f9fafb", border:"1px solid #eeeeee", borderRadius:8, marginBottom:6 }}>
                <span style={{ fontSize:13, fontWeight:700, color:"#0a0a0a" }}>{name}</span>
                <button onClick={() => handleRevoke(name)} style={{ background:"none", border:"none", color:revoking === name ? "#dc2626" : "#888", fontSize:11, fontWeight:800, cursor:"pointer", fontFamily:"inherit" }}>
                  {revoking === name ? "Tap again to stop syncing" : "Revoke"}
                </button>
              </div>
            ))}
            <div style={{ fontSize:10, color:"#bbb" }}>Revoking stops future updates — they keep the copy they already have.</div>
          </div>
        )}
        <input value={targetUser} onChange={e=>{ setTargetUser(e.target.value); setError(null); }}
          onKeyDown={e => e.key === "Enter" && handleShare()}
          placeholder="Recipient's Stack name" autoCorrect="off" autoCapitalize="words" spellCheck={false}
          style={{ ...inp, width:"100%", boxSizing:"border-box", marginBottom:8, fontSize:15, padding:"11px 14px" }} />
        <div style={{ fontSize:11, color:"#bbb", marginBottom:12 }}>The exact name they use in Stack — they need to have opened the app with it first.</div>
        {error && (
          <div style={{ background:"#fef2f2", border:"1px solid #fecaca", borderRadius:8, padding:"9px 12px", fontSize:12, color:"#b91c1c", fontWeight:600, marginBottom:12, lineHeight:1.45 }}>{error}</div>
        )}
        <button onClick={handleShare} disabled={!targetUser.trim()||sharing||!!done}
          style={{ width:"100%", padding:13, background:done?"#16a34a":"#0a0a0a", color:"#fff", border:"none", borderRadius:12, fontFamily:"inherit", fontSize:14, fontWeight:800, cursor:"pointer" }}>
          {done ? `✓ Shared with ${done}` : sharing ? "Sharing..." : "Share split"}
        </button>
        <button onClick={onClose} style={{ width:"100%", padding:11, background:"none", border:"none", color:"#bbb", fontFamily:"inherit", fontSize:13, fontWeight:700, cursor:"pointer", marginTop:4 }}>
          Cancel
        </button>
      </div>
    </div>
  );
}
