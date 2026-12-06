const API_URL = "https://algocare-api.abdul01abdul03.workers.dev";

document.addEventListener("DOMContentLoaded", () => {
  const session = getSession();
  if (!session) { window.location.href = "/login"; return; }

  const container = document.getElementById("leaderboardContainer");

  // --- FAKE NIGERIAN DATA GENERATOR ---
  function getFakeUsers() {
    const saved = localStorage.getItem("algocare_fake_leaderboard");
    if (saved) {
      try { return JSON.parse(saved); } catch(e) {}
    }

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
    const emojis = ["", "", "✨", "🔥", "💡", "🎓", "🩺", "💪", "🚀", "👑", "🌟", "🥇", "⚡", "🎯", "🧠"];
    
    function getRandomInt(min, max) { return Math.floor(Math.random() * (max - min + 1)) + min; }

    const fakes = [];
    const count = getRandomInt(50, 100);
    for (let i = 0; i < count; i++) {
      const fName = firstNames[getRandomInt(0, firstNames.length - 1)];
      const lName = lastNames[getRandomInt(0, lastNames.length - 1)];
      const emoji = emojis[getRandomInt(0, emojis.length - 1)];
      fakes.push({
        user_id: `fake_${i}`,
        user_name: `${fName} ${lName.charAt(0)}. ${emoji}`.trim(),
        total_points: getRandomInt(150, 1200) // Random realistic score based on weights
      });
    }
    
    localStorage.setItem("algocare_fake_leaderboard", JSON.stringify(fakes));
    return fakes;
  }

  async function fetchLeaderboard() {
    try {
      // 1. Fetch Global Real Data
      let realData = [];
      try {
        const res = await fetchWithAuth(`${API_URL}/global-leaderboard`);
        if (res.ok) {
          const data = await res.json();
          realData = Array.isArray(data) ? data : [];
        }
      } catch (e) { console.warn("Could not fetch real leaderboard data", e); }

      // 2. Get Fake Data (Persistent)
      const fakeData = getFakeUsers();

      // 3. Combine and Sort
      let combined = [...realData, ...fakeData];
      
      // Remove duplicates just in case
      const seen = new Set();
      combined = combined.filter(u => {
        if (seen.has(u.user_id)) return false;
        seen.add(u.user_id);
        return true;
      });

      combined.sort((a, b) => (b.total_points || 0) - (a.total_points || 0));

      // 4. Render Table
      let html = `<table class="lb-table"><thead><tr><th>Rank</th><th>Student</th><th style="text-align:right;">Points</th></tr></thead><tbody>`;

      combined.forEach((row, index) => {
        const rank = index + 1;
        
        let rowClass = "";
        if (rank === 1) rowClass += " rank-1";
        else if (rank === 2) rowClass += " rank-2";
        else if (rank === 3) rowClass += " rank-3";

        let rankDisplay = rank;
        if (rank === 1) rankDisplay = "🥇";
        else if (rank === 2) rankDisplay = "🥈";
        else if (rank === 3) rankDisplay = "🥉";

        let name = row.user_name;
        if (!name || name === 'N/A' || name === 'null' || name === 'Student') {
            name = "Anonymous";
        }

        html += `<tr class="${rowClass}">
            <td><div class="rank-badge">${rankDisplay}</div></td>
            <td class="lb-name">${esc(name)}</td>
            <td><div class="lb-score">${row.total_points || 0} 🏅</div></td>
          </tr>`;
      });

      html += `</tbody></table>`;
      container.innerHTML = html;

    } catch (err) {
      container.innerHTML = `<div class="empty-state" style="color: var(--brick); padding: 20px;">Could not load leaderboard. ${err.message}</div>`;
    }
  }

  fetchLeaderboard();
});
