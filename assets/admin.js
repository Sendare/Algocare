const API_URL = "https://algocare-api.abdul01abdul03.workers.dev";

function switchTab(tabName) {
  document.querySelectorAll('.tab-btn').forEach(btn => btn.classList.remove('active'));
  document.querySelectorAll('.tab-content').forEach(el => el.classList.remove('active'));
  document.querySelector(`.tab-btn[onclick="switchTab('${tabName}')"]`).classList.add('active');
  document.getElementById(`tab-${tabName}`).classList.add('active');
}

async function loadAdminData() {
  const loading = document.getElementById("loading");
  loading.style.display = "block";
  
  // Reset skeletons for stat boxes
  ["total-users", "total-tests", "total-feedback", "total-reports"].forEach(id => {
    document.getElementById(id).innerHTML = '<div class="skeleton" style="width: 30px; height: 20px; display:inline-block;"></div>';
  });

  const session = getSession();
  const user = session ? session.user : null;
  if (!user || user.email !== "abdul01abdul03@gmail.com") {
    window.location.href = "/dashboard.html";
    return;
  }

  try {
    const res = await fetchWithAuth(`${API_URL}/admin-data`);
    if (!res.ok) throw new Error(await res.text());
    const data = await res.json();

    // Split Feedback and Question Reports
    const generalFeedback = data.feedback.filter(f => f.test_type !== 'Question Report');
    const questionReports = data.feedback.filter(f => f.test_type === 'Question Report');

    // Populate Stats
    document.getElementById("total-users").textContent = data.users.length;
    document.getElementById("total-tests").textContent = data.totalLogs;
    document.getElementById("total-feedback").textContent = generalFeedback.length;
    document.getElementById("total-reports").textContent = questionReports.length;

    // Populate Users Table
    document.getElementById("users-body").innerHTML = data.users.map(u => `
      <tr>
        <td style="font-weight:600;">${esc(u.name)}</td>
        <td>${esc(u.email)}</td>
        <td>${esc(u.school || "N/A")}</td>
      </tr>
    `).join("");

    // Populate Feedback Table
    document.getElementById("feedback-body").innerHTML = generalFeedback.map(f => `
      <tr id="fb-row-${f.id}">
        <td>${esc(f.user_name || 'Anonymous')}</td>
        <td style="color:var(--amber); font-weight:bold;">${'★'.repeat(f.stars)}</td>
        <td><span class="badge ${f.test_type === 'Bug Report' ? 'badge-bad' : 'badge-good'}">${esc(f.test_type || 'General')}</span></td>
        <td style="max-width: 150px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;" title="${esc(f.comment)}">${esc(f.comment || '-')}</td>
        <td><button class="btn-delete" onclick="deleteFeedback('${f.id}')">Delete</button></td>
      </tr>
    `).join("");

    // Populate Reported Questions Table
    document.getElementById("reports-body").innerHTML = questionReports.map(r => {
      // Extract Question ID from the format "[Question: ID] Reason"
      let qId = "Unknown";
      let reason = r.comment || "";
      const match = reason.match(/\[Question:\s*([^\]]+)\]\s*(.*)/);
      if (match) {
        qId = match[1];
        reason = match[2];
      }
      
      return `
      <tr id="fb-row-${r.id}">
        <td>${esc(r.user_name || 'Anonymous')}</td>
        <td style="font-family:var(--mono); font-size:0.8rem;">${esc(qId)}</td>
        <td style="max-width: 200px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;" title="${esc(reason)}">${esc(reason)}</td>
        <td><button class="btn-delete" onclick="deleteFeedback('${r.id}')">Delete</button></td>
      </tr>
    `}).join("");

    // Populate Articles
    document.getElementById("articles-body").innerHTML = data.articles.map(a => `
      <tr>
        <td>${esc(a.user_name || 'Anonymous')}</td>
        <td style="font-family:var(--mono); font-size:0.8rem;">${esc(a.topic_id)}</td>
        <td>${new Date(a.created_at).toLocaleDateString()}</td>
      </tr>
    `).join("");

    // Populate Exam Logs
    document.getElementById("logs-body").innerHTML = data.logs.map(l => `
      <tr>
        <td>${esc(l.user_name || 'Anonymous')}</td>
        <td style="text-transform:capitalize;">${esc(l.program)}</td>
        <td>${esc((l.test_type || '').replace('_', ' '))}</td>
        <td style="font-weight:bold; color:var(--scrub);">${l.correct}/${l.question_count}</td>
      </tr>
    `).join("");

    loading.style.display = "none";
    switchTab('users');

  } catch (err) {
    loading.textContent = "Error loading data: " + err.message;
    loading.style.color = "var(--brick)";
  }
}

window.deleteFeedback = async function(id) {
  if (!confirm("Are you sure you want to delete this feedback?")) return;
  
  const row = document.getElementById(`fb-row-${id}`);
  if (row) row.style.opacity = "0.5";

  try {
    const res = await fetchWithAuth(`${API_URL}/delete-feedback`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id })
    });
    if (!res.ok) throw new Error(await res.text());
    
    if (row) row.remove();
    // Optionally update the counts without full reload, but a refresh is easier to just trigger here
    loadAdminData();
    
  } catch (err) {
    alert("Failed to delete: " + err.message);
    if (row) row.style.opacity = "1";
  }
};

document.addEventListener("DOMContentLoaded", loadAdminData);
