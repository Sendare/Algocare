const API_URL = "https://algocare-api.abdul01abdul03.workers.dev";

// ---------- helpers ----------
function dEsc(s) {
  return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function dRemove(key) { try { localStorage.removeItem(key); } catch (e) {} }
function dSlug(s) { return typeof s === "string" && /^[a-zA-Z0-9_-]+$/.test(s); }

function dToast(msg) {
  const t = document.createElement("div");
  t.textContent = msg;
  t.style.cssText = "position:fixed;top:80px;left:50%;transform:translateX(-50%);background:#16232e;color:#fff;padding:12px 24px;border-radius:8px;font-weight:600;z-index:2000;max-width:90%;text-align:center;";
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 3000);
}

function dConfirm(title, message, okText, cancelText) {
  return new Promise((resolve) => {
    const old = document.getElementById("dashConfirm"); if (old) old.remove();
    const o = document.createElement("div");
    o.id = "dashConfirm";
    o.style.cssText = "position:fixed;inset:0;background:rgba(22,35,46,.6);display:flex;align-items:center;justify-content:center;z-index:3000;";
    o.innerHTML = `
      <div style="background:#fff;padding:28px;border-radius:16px;max-width:380px;width:90%;text-align:center;font-family:inherit;">
        <h2 style="margin:0 0 10px;font-size:1.3rem;color:#16232e;">${dEsc(title)}</h2>
        <p style="margin:0 0 22px;color:#55626d;font-size:0.95rem;line-height:1.5;">${dEsc(message)}</p>
        <div style="display:flex;gap:10px;">
          <button id="dcCancel" style="flex:1;padding:14px;border-radius:8px;border:1px solid #d8dde1;background:#fff;font-weight:700;cursor:pointer;">${dEsc(cancelText)}</button>
          <button id="dcOk" style="flex:1;padding:14px;border-radius:8px;border:none;background:#1f6f5c;color:#fff;font-weight:700;cursor:pointer;">${dEsc(okText)}</button>
        </div>
      </div>`;
    document.body.appendChild(o);
    const done = (v) => { o.remove(); resolve(v); };
    o.querySelector("#dcOk").addEventListener("click", () => done(true));
    o.querySelector("#dcCancel").addEventListener("click", () => done(false));
  });
}

function currentProg() {
  const saved = localStorage.getItem("algocare_dashboard_prog");
  return dSlug(saved) && saved !== "public-health" ? saved : "nursing";
}

// ---------- unfinished exam ----------
async function checkUnfinishedExam(targetMode, selectedProg) {
  let state = null;
  try { state = JSON.parse(localStorage.getItem("algocare_exam_state") || "null"); }
  catch (e) { dRemove("algocare_exam_state"); return false; }
  if (!state) return false;                       
  if (state.isFinished || !state.search || (state.endTime && Date.now() >= state.endTime)) {
    dRemove("algocare_exam_state");
    return false;
  }                                                 
  if (state.mode !== targetMode) return false;

  const resumeProg = dSlug(state.prog) ? state.prog : selectedProg;                                   
  const resume = await dConfirm(                      
    "Unfinished exam",
    "You have an unfinished exam. Resume where you left off, or start a new one?",
    "Resume", "Start new"                           
  );
  if (resume) {                                       
    const p = new URLSearchParams(state.search);
    p.set("resume", "1");                             
    window.location.href = `${resumeProg}/cbt/exam.html?${p.toString()}`;
    return true;                                    
  }
  dRemove("algocare_exam_state");                   
  return false;                                   
}

// Click interception is attached immediately (no waiting on the network)                           
document.addEventListener("click", async (e) => {   
  const link = e.target && e.target.closest ? e.target.closest("#link-practice, #link-realfeel") : null;
  if (!link) return;
  e.preventDefault();                               
  const targetMode = link.id === "link-practice" ? "practice" : "real_feel";                          
  const page = targetMode === "practice" ? "practice-setup.html" : "exam-setup.html";                 
  const prog = currentProg();
  let resumed = false;                              
  try { resumed = await checkUnfinishedExam(targetMode, prog); } catch (err) { console.warn(err); }   
  if (!resumed) window.location.href = `${prog}/cbt/${page}`;                                       
});                                                                                                 

// ---------- tabs / links / stats ----------
let dashUser = null;                              
let statsRequestId = 0;                                                                             
function setupProgramTabs() {
  const tabs = document.querySelectorAll(".prog-tab");                                                
  tabs.forEach(tab => tab.addEventListener("click", () => updateLinks(tab.dataset.prog, true)));
  updateLinks(currentProg(), false);
}                                                 
                                                    
function updateLinks(prog, fetchStats) {            
  const tabs = document.querySelectorAll(".prog-tab");
  if (prog === "public-health") {
    dToast("Public Health is coming soon! Stay tuned.");                                                
    const savedProg = currentProg();
    tabs.forEach(t => t.classList.toggle("active", t.dataset.prog === savedProg));
    return;                                         
  }
  if (!dSlug(prog)) prog = "nursing";
  tabs.forEach(t => t.classList.toggle("active", t.dataset.prog === prog));                           
  const linkArticles = document.getElementById("link-articles");
  const linkLeaderboard = document.getElementById("link-leaderboard");                                
  if (linkArticles) linkArticles.href = `${prog}/index.html`;                                         
  if (linkLeaderboard) linkLeaderboard.href = `leaderboard.html?prog=${prog}`;
  try { localStorage.setItem("algocare_dashboard_prog", prog); } catch (e) {}                         
  if (fetchStats) updateStats(prog);
}                                                 
                                                    
async function updateStats(prog) {
  const statQs = document.getElementById("stat-qs");
  const statScore = document.getElementById("stat-score");
  const statStreak = document.getElementById("stat-streak");                                          
  const statRank = document.getElementById("stat-rank");
  const recentList = document.getElementById("recentScoresList");
  if (!statQs || !dashUser) return;
  const reqId = ++statsRequestId;
  const dash = `<span style="font-size: 0.9rem; color: var(--ink-soft);">-</span>`;

  try {
    const res = await fetchWithAuth(`${API_URL}/get-stats?program=${encodeURIComponent(prog)}`);        
    if (!res.ok) throw new Error(`Worker Error ${res.status}`);                                         
    const raw = await res.json();
    if (reqId !== statsRequestId) return; // a newer tab click superseded this
    const data = Array.isArray(raw) ? raw : [];

    if (data.length === 0) {
      statQs.innerHTML = "0"; statScore.innerHTML = "0%"; statStreak.innerHTML = "🔥 0";
      if (statRank) statRank.innerHTML = "-";           
      recentList.innerHTML = `<li style="padding: 8px 0; color: var(--ink-soft);">No tests taken yet.</li>`;                                                
      return;                                         
    }                                                                                                   
    const toKey = (d) => d.toLocaleDateString('en-CA');
    const todayDate = new Date();                     
    const today = toKey(todayDate);                   
    const yDate = new Date(); yDate.setDate(yDate.getDate() - 1);                                       
    const yesterday = toKey(yDate);               
    
    statQs.innerHTML = data.filter(d => toKey(new Date(d.created_at)) === today)                          
      .reduce((sum, d) => sum + (d.attempted || d.question_count || 0), 0);                                                                               
    const totalCorrect = data.reduce((sum, d) => sum + (d.correct || 0), 0);
    const totalQuestions = data.reduce((sum, d) => sum + (d.question_count || 0), 0);
    statScore.innerHTML = totalQuestions > 0 ? `${Math.round((totalCorrect / totalQuestions) * 100)}%` : "0%";

    const dates = [...new Set(data.map(d => toKey(new Date(d.created_at))))].sort().reverse();
    let streak = 0;                                   
    if (dates.length > 0 && (dates[0] === today || dates[0] === yesterday)) {                             
      const cursor = new Date(dates[0] + "T00:00:00");                                                    
      for (const ds of dates) {
        if (ds === toKey(cursor)) { streak++; cursor.setDate(cursor.getDate() - 1); } else { break; }
      }
    }
    statStreak.innerHTML = `🔥 ${streak}`;                                                              
    
    // Fetch Global Leaderboard Rank
    if (statRank) {
      try {
        const [lbRes, fakeRes] = await Promise.all([
          fetchWithAuth(`${API_URL}/global-leaderboard`).catch(() => null),
          fetch('/assets/fake_leaderboard.json?v=' + new Date().getTime()).catch(() => null)
        ]);

        if (reqId !== statsRequestId) return;

        let realData = [];
        if (lbRes && lbRes.ok) realData = await lbRes.json();
        
        let fakeData = [];
        if (fakeRes && fakeRes.ok) fakeData = await fakeRes.json();

        let combined = [...realData, ...fakeData];
        
        const seen = new Set();
        combined = combined.filter(u => {
          if (seen.has(u.user_id)) return false;
          seen.add(u.user_id);
          return true;
        });

        combined.sort((a, b) => (b.total_points || 0) - (a.total_points || 0));

        const myIndex = combined.findIndex(r => r.user_id === dashUser.id);
        
        if (myIndex !== -1) {
          const rank = myIndex + 1;
          let displayRank = `#${rank}`;
          if (rank === 1) displayRank = "🥇 #1";
          else if (rank === 2) displayRank = "🥈 #2";
          else if (rank === 3) displayRank = "🥉 #3";
          statRank.innerHTML = `<span style="font-size: 1rem; color: var(--scrub);">${displayRank}</span>`;
        } else { 
          statRank.innerHTML = dash; 
        }
      } catch (e) { statRank.innerHTML = dash; }
    }
                                                    
    recentList.innerHTML = data.slice(0, 3).map(r => {
      const qc = r.question_count || 0;
      const pct = qc > 0 ? Math.round(((r.correct || 0) / qc) * 100) : 0;
      const color = pct >= 50 ? 'var(--scrub)' : 'var(--brick)';                                          
      const ident = String(r.test_identifier || '').replace(/-/g, ' ');                                   
      const shortId = ident.length > 15 ? ident.substring(0, 15) + "..." : ident;                         
      const title = r.test_type === 'real_feel' ? 'Real-Feel Exam' : 'Practice: ' + shortId;
      return `<li style="display:flex; justify-content:space-between; padding: 12px 0; border-bottom: 1px solid var(--grey-line);"><span style="font-weight:600; color:var(--ink);">${dEsc(title)}</span><span style="color: ${color}; font-weight: 700;">${r.correct || 0}/${qc} (${pct}%)</span></li>`;
    }).join("");
  } catch (err) {
    if (reqId !== statsRequestId) return;
    recentList.innerHTML = `<li style="padding: 8px 0; color: var(--brick); font-size:0.8rem;">Could not load stats. ${dEsc(err.message)}</li>`;
  }
}                                                                                                   

// ---------- profile ----------
function nameFromUser(u) {
  const meta = (u && u.user_metadata) || {};        
  if (meta.username && meta.username.trim() !== "") return meta.username;                             
  if (meta.name && meta.name.trim() !== "") return meta.name.split(' ')[0];                           
  const em = (u && u.email) || "";
  return em.split('@')[0] || "Student";           
}                                                                                                   
function setAvatar(url, name) {                     
  const el = document.getElementById("dashAvatar");
  if (!el) return;                                  
  if (typeof url === "string" && /^https:\/\//i.test(url)) {                                            
    el.textContent = "";                              
    const img = document.createElement("img");        
    img.src = url; img.alt = "Profile";
    img.onerror = () => { el.textContent = name.charAt(0).toUpperCase(); };
    el.appendChild(img);
  } else {
    el.textContent = name.charAt(0).toUpperCase();
  }
}

async function checkAdmin() {                       
  try {
    const adminRes = await fetchWithAuth(`${API_URL}/check-admin`);
    if (!adminRes.ok) return;                         
    const adminData = await adminRes.json();
    if (adminData.isAdmin) {
      const container = document.getElementById("adminBtnContainer");
      if (container) container.innerHTML = `<a href="admin.html" style="display:inline-flex; align-items:center; gap:8px; background:var(--ink); color:#fff; padding:10px 16px; border-radius:8px; font-weight:700; text-decoration:none; font-size:0.85rem; box-shadow: var(--shadow-sm);">🛡️ Admin Panel</a>`;
    }
  } catch (err) { console.warn("Admin check failed", err); }
}

async function bootDashboard() {
  try { setupProgramTabs(); } catch (e) { console.error(e); }
                                                    
  let session = null;
  try { session = getSession(); } catch (e) { console.error(e); }                                     
  if (!session || !session.user) { window.location.href = "login"; return; }
  dashUser = session.user;

  let displayName = nameFromUser(dashUser);
  const greeting = document.getElementById("greeting");
  if (greeting) greeting.textContent = displayName;
  setAvatar(dashUser.user_metadata && dashUser.user_metadata.avatar_url, displayName);
                                                    
  updateStats(currentProg());
  checkAdmin();

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 6000);
    const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { "apikey": SUPABASE_ANON_KEY, "Authorization": `Bearer ${session.access_token}` },
      signal: ctrl.signal                             
    });
    clearTimeout(timer);                              
    if (res.ok) {
      const freshUser = await res.json();               
      if (freshUser && typeof freshUser === "object") {
        const meta = freshUser.user_metadata || {};
        session.user.user_metadata = meta;
        try { localStorage.setItem("algocare_session", JSON.stringify(session)); } catch (e) {}             
        displayName = nameFromUser(freshUser.email ? freshUser : { user_metadata: meta, email: dashUser.email });                                             
        if (greeting) greeting.textContent = displayName;
        setAvatar(meta.avatar_url, displayName);        
      }
    }
  } catch (err) { console.warn("Profile refresh failed", err); }                                    
}                                                 
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bootDashboard);
else bootDashboard();
