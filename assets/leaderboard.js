const API_URL = "https://algocare-api.abdul01abdul03.workers.dev";

document.addEventListener("DOMContentLoaded", async () => {
  const session = getSession();
  if (!session) { window.location.href = "/login"; return; }

  const container = document.getElementById("leaderboardContainer");

  async function fetchLeaderboard() {
    try {
      // 1. Fetch Real Global Data
      let realData = [];
      try {
        const res = await fetchWithAuth(`${API_URL}/global-leaderboard`);
        if (res.ok) {
          const data = await res.json();
          realData = Array.isArray(data) ? data : [];
        }
      } catch (e) { console.warn("Could not fetch real leaderboard data", e); }

      // 2. Fetch Fake Data (Static JSON File)
      let fakeData = [];
      try {
        const fakeRes = await fetch('/assets/fake_leaderboard.json?v=' + new Date().getTime());
        if (fakeRes.ok) {
          fakeData = await fakeRes.json();
        }
      } catch (e) { console.warn("Could not fetch fake leaderboard data", e); }

      // 3. Combine, filter duplicates, and sort
      let combined = [...realData, ...fakeData];
      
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

        // Name fallback logic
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
