const API_URL = "https://algocare-api.abdul01abdul03.workers.dev";

document.addEventListener("DOMContentLoaded", () => {
  const session = getSession();
  if (!session) { window.location.href = "/login"; return; }

  const urlParams = new URLSearchParams(window.location.search);
  const program = urlParams.get("prog") || "nursing";
  
  let currentMode = "real_feel";
  const container = document.getElementById("leaderboardContainer");
  const toggleBtns = document.querySelectorAll(".toggle-btn");

  // --- FAKE NIGERIAN DATA ---
  const firstNames = [
    "Adebayo", "Chinedu", "Aisha", "Oluwaseun", "Emeka", "Fatima", "Temitope", "Obinna", "Zainab", "Ayomide",
    "Ibrahim", "Ngozi", "Babatunde", "Chiamaka", "Musa", "Funmilayo", "Oluwafemi", "Ifeoma", "Abubakar", "Folake",
    "Uche", "Halima", "Akintunde", "Adaeze", "Yusuf", "Olamide", "Chisom", "Bello", "Damilola", "Ezinne",
    "Sadiq", "Oluwatobi", "Nkechi", "Kelechi", "Amina", "Bolaji", "Tochukwu", "Hauwa", "Folarin", "Chidi"
  ];

  const lastNames = [
    "Okafor", "Adeyemi", "Bello", "Nwachukwu", "Abubakar", "Oluwole", "Eze", "Adebisi", "Musa", "Chukwu",
    "Ibrahim", "Ogunleye", "Okonkwo", "Aliyu", "Afolabi", "Nnamdi", "Yusuf", "Adesina", "Obi", "Sani"
  ];

  const emojis = ["", "","", "","","","","","🔥", "💡", "🎓", "🩺", "💪", "👑", "🌟", "⚡", "🎯", "🥰","😎", "💊", "💊" , "💊", "🩸", "💉", "", "", "🩺"];

  function getRandomInt(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
  }

  function generateFakeUsers(count) {
    const fakes = [];
    for (let i = 0; i < count; i++) {
      const fName = firstNames[getRandomInt(0, firstNames.length - 1)];
      const lName = lastNames[getRandomInt(0, lastNames.length - 1)];
      const emoji = emojis[getRandomInt(0, emojis.length - 1)];
      fakes.push({
        user_id: `fake_${i}`,
        user_name: `${fName} ${lName.charAt(0)}. ${emoji}`,
        total_correct: getRandomInt(15, 180) // Random score
      });
    }
    return fakes;
  }

  async function fetchLeaderboard(mode) {
    container.innerHTML = `
      <table class="lb-table">
        <thead><tr><th>Rank</th><th>Student</th><th style="text-align:right;">Score</th></tr></thead>
        <tbody>
          <tr><td><div class="skeleton skeleton-text" style="width: 30px; margin:0 auto;"></div></td><td><div class="skeleton skeleton-text" style="width: 120px;"></div></td><td><div class="skeleton skeleton-text"t style="width: 50px; float:right;"></div></td></tr>
          <tr><td><div class="skeleton skeleton-text" style="width: 30px; margin:0 auto;"></div></td><td><div class="skeleton skeleton-text" style="width: 100px;"></div></td><td><div class="skeleton skeleton-text" style="width: 50px; float:right;"></div></td></tr>
          <tr><td><div class="skeleton skeleton-text" style="width: 30px; margin:0 auto;"></div></td><td><div class="skeleton skeleton-text" style="width: 140px;"></div></td><td><div class="skeleton skeleton-text" style="width: 50px; float:right;"></div></td></tr>
        </tbody>
      </table>
    `;

    try {
      // 1. Fetch Real Data
      let realData = [];
      try {
        const res = await fetchWithAuth(`${API_URL}/leaderboard?program=${program}&mode=${mode}`);
        if (res.ok) {
          const data = await res.json();
          realData = Array.isArray(data) ? data : [];
        }
      } catch (e) { console.warn("Could not fetch real leaderboard data", e); }

      // 2. Generate Fake Data (50 - 100 users)
      const fakeCount = getRandomInt(50, 100);
      const fakeData = generateFakeUsers(fakeCount);

      // 3. Combine and Sort
      let combined = [...realData, ...fakeData];
      
      // Remove duplicates (just in case)
      const seen = new Set();
      combined = combined.filter(u => {
        if (seen.has(u.user_id)) return false;
        seen.add(u.user_id);
        return true;
      });

      combined.sort((a, b) => (b.total_correct || 0) - (a.total_correct || 0));

      // 4. Render Table
      let html = `<table class="lb-table"><thead><tr><th>Rank</th><th>Student</th><th style="text-align:right;">Score</th></tr></thead><tbody>`;

      combined.forEach((row, index) => {
        const isMe = row.user_id === session.user.id;
        const rank = index + 1;
        
        let rowClass = "";
        if (isMe) rowClass += " is-me";
        if (rank === 1) rowClass += " rank-1";
        else if (rank === 2) rowClass += " rank-2";
        else if (rank === 3) rowClass += " rank-3";

        let rankDisplay = rank;
        if (rank === 1) rankDisplay = "🥇";
        else if (rank === 2) rankDisplay = "🥈";
        else if (rank === 3) rankDisplay = "🥉";

        // Handle missing names gracefully
        let name = row.user_name;
        if (!name || name === 'N/A' || name === 'null') {
            name = "Student";
        }

        html += `<tr class="${rowClass}">
            <td><div class="rank-badge">${rankDisplay}</div></td>
            <td class="lb-name">${esc(name)} ${isMe ? '(You)' : ''}</td>
            <td><div class="lb-score">${row.total_correct || 0} 🏅</div></td>
          </tr>`;
      });

      html += `</tbody></table>`;
      container.innerHTML = html;

    } catch (err) {
      container.innerHTML = `<div class="empty-state" style="color: var(--brick); padding: 20px;">Could not load leaderboard. ${err.message}</div>`;
    }
  }

  toggleBtns.forEach(btn => {
    btn.addEventListener("click", () => {
      toggleBtns.forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      currentMode = btn.dataset.mode;
      fetchLeaderboard(currentMode);
    });
  });

  fetchLeaderboard(currentMode);
});
