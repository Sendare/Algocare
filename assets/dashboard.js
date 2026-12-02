const API_URL = "https://algocare-api.abdul01abdul03.workers.dev";

// 1. Attach Event Listeners IMMEDIATELY (fixes fast-click bug)
document.addEventListener("DOMContentLoaded", () => {
  const linkPractice = document.getElementById("link-practice");
  const linkRealfeel = document.getElementById("link-realfeel");

  if (linkPractice) {
    linkPractice.addEventListener("click", (e) => {
      e.preventDefault();
      const prog = localStorage.getItem("algocare_dashboard_prog") || "nursing";
      checkUnfinishedExam("practice", prog, `/${prog}/cbt/practice-setup.html`);
    });
  }

  if (linkRealfeel) {
    linkRealfeel.addEventListener("click", (e) => {
      e.preventDefault();
      const prog = localStorage.getItem("algocare_dashboard_prog") || "nursing";
      checkUnfinishedExam("real_feel", prog, `/${prog}/cbt/exam-setup.html`);
    });
  }
});

// 2. Custom Modal Interceptor (fixes WebView blocking confirm)
function checkUnfinishedExam(targetMode, prog, targetUrl) {
  const savedExamStr = localStorage.getItem("algocare_exam_state");
  if (!savedExamStr) { window.location.href = targetUrl; return; }

  try {
    const state = JSON.parse(savedExamStr);
    
    // Clear if expired or finished
    if (state.isFinished || (state.endTime && Date.now() >= state.endTime)) {
      localStorage.removeItem("algocare_exam_state");
      window.location.href = targetUrl; 
      return;
    }

    // If the saved mode matches the button clicked, show custom modal
    if (state.mode === targetMode) {
      const overlay = document.createElement("div");
      overlay.className = "modal-overlay";
      overlay.innerHTML = `
        <div class="modal-content">
          <h2>Unfinished Exam</h2>
          <p>You have an unfinished ${targetMode === 'practice' ? 'Practice' : 'Real-Feel'} exam. Do you want to resume or start a new one?</p>
          <div class="modal-actions" style="flex-direction: column;">
            <button class="btn" id="resumeBtn" style="width:100%;">Resume Exam</button>
            <button class="btn btn-secondary" id="newBtn" style="width:100%;">Start New Exam</button>
          </div>
        </div>
      `;
      document.body.appendChild(overlay);

      document.getElementById("resumeBtn").onclick = () => {
        window.location.href = `/${prog}/cbt/exam.html${state.search}`;
      };
      
      document.getElementById("newBtn").onclick = () => {
        localStorage.removeItem("algocare_exam_state");
        localStorage.removeItem("algocare_results_state"); // Clear stale results too
        window.location.href = targetUrl;
      };
    } else {
      // If mode doesn't match, just go to the target URL
      window.location.href = targetUrl;
    }
  } catch (e) {
    localStorage.removeItem("algocare_exam_state");
    window.location.href = targetUrl;
  }
}

// 3. Load Dashboard Data Safely
document.addEventListener("DOMContentLoaded", async () => {
  try {
    const session = getSession();
    if (!session) { window.location.href = "/login"; return; }

    const user = session.user;
    
    let displayName = "Student";
    try {
      const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
        headers: { "apikey": SUPABASE_ANON_KEY, "Authorization": `Bearer ${session.access_token}` }
      });
      const freshUser = await res.json();
      const meta = freshUser.user_metadata || {};
      if (meta.username && meta.username.trim() !== "") displayName = meta.username;
      else if (meta.name && meta.name.trim() !== "") displayName = meta.name.split(' ')[0];
      else displayName = freshUser.email.split('@')[0];
      session.user.user_metadata = meta;
      localStorage.setItem("algocare_session", JSON.stringify(session));
    } catch (err) { displayName = user.user_metadata?.username || user.email.split('@')[0]; }

    document.getElementById("greeting").textContent = displayName;
    
    const dashAvatar = document.getElementById("dashAvatar");
    if (dashAvatar) {
      const avatarUrl = user.user_metadata?.avatar_url;
      if (avatarUrl) dashAvatar.innerHTML = `<img src="${avatarUrl}" alt="Profile">`;
      else dashAvatar.textContent = displayName.charAt(0).toUpperCase();
    }

    try {
      const adminRes = await fetchWithAuth(`${API_URL}/check-admin`);
      if (adminRes.ok) {
        const adminData = await adminRes.json();
        if (adminData.isAdmin) {
          const container = document.getElementById("adminBtnContainer");
          if (container) container.innerHTML = `<a href="/admin.html" style="display:inline-flex; align-items:center; gap:8px; background:var(--ink); color:#fff; padding:10px 16px; border-radius:8px; font-weight:700; text-decoration:none; font-size:0.85rem; box-shadow: var(--shadow-sm);">🛡️ Admin Panel</a>`;
        }
      }
    } catch (err) { console.warn("Admin check failed", err); }

    const tabs = document.querySelectorAll(".prog-tab");
    const linkArticles = document.getElementById("link-articles");
    const linkLeaderboard = document.getElementById("link-leaderboard");

    async function updateStats(prog) {
      const statQs = document.getElementById("stat-qs");
      const statScore = document.getElementById("stat-score");
      const statStreak = document.getElementById("stat-streak");
      const statRank = document.getElementById("stat-rank");
      const recentList = document.getElementById("recentScoresList");
      if (!statQs) return; 
      
      try {
        const res = await fetchWithAuth(`${API_URL}/get-stats?program=${prog}`);
        if (!res.ok) throw new Error(`Worker Error ${res.status}`);
        const data = await res.json();
        
        if (data.length === 0) {
          statQs.innerHTML = "0"; statScore.innerHTML = "0%"; statStreak.innerHTML = "🔥 0";
          if (statRank) statRank.innerHTML = "-";
          recentList.innerHTML = `<li style="padding: 8px 0; color: var(--ink-soft);">No tests taken yet.</li>`;
          return;
        }

        const today = new Date().toLocaleDateString('en-CA'); 
        statQs.innerHTML = data.filter(d => new Date(d.created_at).toLocaleDateString('en-CA') === today).reduce((sum, d) => sum + (d.attempted || d.question_count || 0), 0);
        
        const totalCorrect = data.reduce((sum, d) => sum + d.correct, 0);
        const totalQuestions = data.reduce((sum, d) => sum + d.question_count, 0);
        statScore.innerHTML = totalQuestions > 0 ? `${Math.round((totalCorrect / totalQuestions) * 100)}%` : "0%";
        
        const dates = [...new Set(data.map(d => new Date(d.created_at).toLocaleDateString('en-CA')))].sort().reverse();
        let streak = 0;
        const yesterday = new Date(Date.now() - 86400000).toLocaleDateString('en-CA');
        if (dates.length > 0 && (dates[0] === today || dates[0] === yesterday)) {
          let expectedDate = new Date(dates[0]);
          for (let dateStr of dates) {
            if (dateStr === expectedDate.toLocaleDateString('en-CA')) { streak++; expectedDate.setDate(expectedDate.getDate() - 1); } else { break; }
          }
        }
        statStreak.innerHTML = `🔥 ${streak}`;

        if (statRank) {
          try {
            const lbRes = await fetchWithAuth(`${API_URL}/leaderboard?program=${prog}&mode=practice`);
            if (lbRes.ok) {
              const lbData = await lbRes.json();
              const myIndex = lbData.findIndex(r => r.user_id === user.id);
              if (myIndex !== -1) {
                const rank = myIndex + 1;
                let displayRank = `#${rank}`;
                if (rank === 1) displayRank = "🥇 #1";
                else if (rank === 2) displayRank = "🥈 #2";
                else if (rank === 3) displayRank = "🥉 #3";
                statRank.innerHTML = `<span style="font-size: 1rem; color: var(--scrub);">${displayRank}</span>`;
              } else { statRank.innerHTML = `<span style="font-size: 0.9rem; color: var(--ink-soft);">-</span>`; }
            } else { statRank.innerHTML = `<span style="font-size: 0.9rem; color: var(--ink-soft);">-</span>`; }
          } catch { statRank.innerHTML = `<span style="font-size: 0.9rem; color: var(--ink-soft);">-</span>`; }
        }

        recentList.innerHTML = data.slice(0, 3).map(r => {
          const pct = Math.round((r.correct / r.question_count) * 100);
          const color = pct >= 50 ? 'var(--scrub)' : 'var(--brick)';
          const title = r.test_type === 'real_feel' ? 'Real-Feel Exam' : 'Practice: ' + (r.test_identifier || '').replace(/-/g, ' ').substring(0, 15);
          return `<li style="display:flex; justify-content:space-between; padding: 12px 0; border-bottom: 1px solid var(--grey-line);"><span style="font-weight:600; color:var(--ink);">${esc(title)}...</span><span style="color: ${color}; font-weight: 700;">${r.correct}/${r.question_count} (${pct}%)</span></li>`;
        }).join("");
      } catch (err) { recentList.innerHTML = `<li style="padding: 8px 0; color: var(--brick); font-size:0.8rem;">ERROR: ${err.message}</li>`; }
    }

    function updateLinks(prog) {
      if (prog === "public-health") {
        alert("Public Health is coming soon! Stay tuned.");
        const savedProg = localStorage.getItem("algocare_dashboard_prog") || "nursing";
        tabs.forEach(t => t.classList.toggle("active", t.dataset.prog === savedProg));
        return;
      }
      tabs.forEach(t => t.classList.toggle("active", t.dataset.prog === prog));
      if (linkArticles) linkArticles.href = `/${prog}/index.html`;
      if (linkLeaderboard) linkLeaderboard.href = `/leaderboard.html?prog=${prog}`;
      localStorage.setItem("algocare_dashboard_prog", prog);
      updateStats(prog);
    }

    tabs.forEach(tab => tab.addEventListener("click", () => updateLinks(tab.dataset.prog)));
    updateLinks(localStorage.getItem("algocare_dashboard_prog") || "nursing");

  } catch (err) { console.error("CRITICAL DASHBOARD ERROR:", err); }
});
