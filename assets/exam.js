// ===== Exam Engine (fixed) =====
const params = new URLSearchParams(window.location.search);
let mode = params.get("mode") === "real_feel" ? "real_feel" : "practice";
const prog = params.get("prog") || "nursing";
const testNum = params.get("test");
const coursesParam = params.get("courses");
const topicId = params.get("topic");
const wantsResume = params.get("resume") === "1";
const requestedCount = parseInt(params.get("count"), 10) || null;
const secondsPerQuestion = parseInt(params.get("spq"), 10) || 30;
const minAnsweredParam = parseInt(params.get("min"), 10) || null;

// URL without the "resume" flag, used to match saved state
const SEARCH_KEY = (function () {
  const p = new URLSearchParams(window.location.search);
  p.delete("resume");
  const s = p.toString();
  return s ? "?" + s : "";
})();

const isValidSlug = (str) => /^[a-zA-Z0-9_-]+$/.test(str);
let paramError = null;
if (!isValidSlug(prog)) paramError = { msg: "Invalid program parameter.", to: "../../dashboard.html" };
else if (testNum && !isValidSlug(testNum)) paramError = { msg: "Invalid test parameter.", to: "exam-setup.html" };
else if (topicId && !isValidSlug(topicId)) paramError = { msg: "Invalid topic parameter.", to: "practice-setup.html" };
else if (coursesParam && !coursesParam.split(",").every(isValidSlug)) paramError = { msg: "Invalid course parameter.", to: "practice-setup.html" };

let subjects = [];
let questions = {};
let currentIndexes = {};
let activeSubject = "";
let answers = {};
let flags = [];
let endTime = null, totalDuration = 0, timerInterval = null, attemptId = null;
let isCatchingSkips = false;
let isFinished = false;

// ---------- helpers ----------
function htm(s) {
  return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function lsGetJSON(key) {
  try { const s = localStorage.getItem(key); return s ? JSON.parse(s) : null; }
  catch (e) { try { localStorage.removeItem(key); } catch (e2) {} return null; }
}
function lsSetJSON(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { console.warn("Storage failed", e); }
}
function lsRemove(key) { try { localStorage.removeItem(key); } catch (e) {} }
function navType() {
  try { const e = performance.getEntriesByType("navigation")[0]; return e ? e.type : "navigate"; }
  catch (e) { return "navigate"; }
}
async function getJSON(url) {
  const res = await fetch(url, { cache: "no-cache" });
  if (!res.ok) throw new Error("HTTP " + res.status + " for " + url);
  return res.json();
}
function cleanQuestions(pool) {
  if (!Array.isArray(pool)) return [];
  return pool.filter(q => q && q.question_id && q.question && q.options && typeof q.options === "object" && (q.answer in q.options));
}
function shuffle(arr) { let a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

function showToast(msg) {
  const t = document.createElement("div"); t.className = "toast"; t.textContent = msg;
  document.body.appendChild(t); setTimeout(() => t.remove(), 3000);
}
function openModal(innerHtml) {
  closeModal();
  const m = document.createElement("div");
  m.className = "modal-overlay"; m.id = "algoModal";
  m.innerHTML = `<div class="modal-content">${innerHtml}</div>`;
  document.body.appendChild(m);
  return m;
}
function closeModal() { const m = document.getElementById("algoModal"); if (m) m.remove(); }
function showLoadError(msg) {
  const root = document.getElementById("examRoot");
  const back = mode === "real_feel" ? "exam-setup.html" : "practice-setup.html";
  if (root) root.innerHTML = `<div class="empty-state" style="text-align:center; padding:40px;">${htm(msg || "Error loading exam.")} <a href="${back}">Go back</a></div>`;
}

// ---------- state ----------
function saveState() {
  if (isFinished) return;
  lsSetJSON("algocare_exam_state", { mode, prog, subjects, questions, currentIndexes, activeSubject, answers, flags, endTime, totalDuration, attemptId, isCatchingSkips, isFinished: false, search: SEARCH_KEY });
}
function loadState() {
  const state = lsGetJSON("algocare_exam_state");
  if (!state || state.isFinished) return null;
  if (state.mode !== mode || state.search !== SEARCH_KEY) return null;
  if (!state.subjects || !state.questions || !state.subjects.length) return null;
  if (state.endTime && Date.now() >= state.endTime) { clearState(); return null; }
  return state;
}
function clearState() { lsRemove("algocare_exam_state"); }

function getAnsweredCount() { return Object.keys(answers).length; }
function getTotalQuestions() { return subjects.reduce((acc, sub) => acc + (questions[sub] ? questions[sub].length : 0), 0); }
function getMinAnswered() {
  const total = getTotalQuestions();
  if (minAnsweredParam) return Math.min(minAnsweredParam, total);
  return mode === "real_feel" ? Math.floor(total / 2) : Math.min(1, total);
}

// ---------- init ----------
async function init() {
  const nt = navType();
  const reloadLike = (nt === "reload" || nt === "back_forward");

  // Results screen: only restored on reload / back-forward, never on a fresh visit
  const r = lsGetJSON("algocare_results_state");
  if (r) {
    if (reloadLike && r.search === SEARCH_KEY && r.mode === mode && r.subjects && r.questions && r.answers) {
      subjects = r.subjects; questions = r.questions; answers = r.answers; mode = r.mode; attemptId = r.attemptId || null;
      try { window.siteIndex = await getJSON("../site_index.json"); } catch (e) { console.warn(e); }
      finishExam(r.timedOut, true);
      return;
    }
    lsRemove("algocare_results_state");
  }

  // Unfinished exam: only resumed when explicitly asked (dashboard "resume") or on reload
  const saved = loadState();
  if (saved && (wantsResume || reloadLike)) {
    subjects = saved.subjects; questions = saved.questions;
    currentIndexes = saved.currentIndexes || {};
    answers = saved.answers || {}; flags = saved.flags || [];
    endTime = saved.endTime; attemptId = saved.attemptId; isCatchingSkips = !!saved.isCatchingSkips;
    activeSubject = subjects.includes(saved.activeSubject) ? saved.activeSubject : subjects[0];
    subjects.forEach(s => { if (typeof currentIndexes[s] !== "number") currentIndexes[s] = 0; });
    totalDuration = saved.totalDuration > 0 ? saved.totalDuration : getTotalQuestions() * secondsPerQuestion;
    try { window.siteIndex = await getJSON("../site_index.json"); } catch (e) { console.warn(e); }
    render(); startTimer();
    return;
  }

  // Fresh start: discard any older unfinished exam
  clearState();
  subjects = []; questions = {}; currentIndexes = {}; answers = {}; flags = [];

  try {
    try { window.siteIndex = await getJSON("../site_index.json"); } catch (e) { console.warn(e); }

    if (mode === "practice") {
      if (topicId) {
        const pool = cleanQuestions(await getJSON(`../data/questions/${topicId}.json`));
        subjects = ["Topic Practice"];
        questions["Topic Practice"] = shuffle(pool).slice(0, requestedCount || 20);
        currentIndexes["Topic Practice"] = 0;
      } else if (coursesParam) {
        const slugs = coursesParam.split(",");
        const courseNames = {};
        if (Array.isArray(window.siteIndex)) window.siteIndex.forEach(item => { courseNames[item.course_slug] = item.course; });
        const pools = {};
        let totalLoaded = 0;
        for (const slug of slugs) {
          try {
            const pool = cleanQuestions(await getJSON(`../data/course_pools/${slug}.json`));
            if (!pool.length) continue;
            let name = courseNames[slug] || slug;
            if (pools[name]) name = `${name} (${slug})`;
            subjects.push(name);
            pools[name] = shuffle(pool);
            currentIndexes[name] = 0;
            totalLoaded += pool.length;
          } catch (e) { console.warn("Skipping course", slug, e); }
        }
        const totalAllowed = requestedCount ? Math.min(requestedCount, totalLoaded) : totalLoaded;
        let distributed = 0;
        subjects.forEach(sub => questions[sub] = []);
        while (distributed < totalAllowed) {
          let added = false;
          for (let i = 0; i < subjects.length && distributed < totalAllowed; i++) {
            const sub = subjects[i];
            if (pools[sub].length > 0) { questions[sub].push(pools[sub].shift()); distributed++; added = true; }
          }
          if (!added) break;
        }
        subjects = subjects.filter(s => questions[s].length > 0);
      } else {
        throw new Error("No topic or courses selected");
      }
    } else {
      if (!testNum) throw new Error("No test selected");
      const pool = cleanQuestions(await getJSON(`../data/real_feel_tests/test_${testNum}.json`));
      subjects = ["Real-Feel Exam"];
      questions["Real-Feel Exam"] = shuffle(pool);
      currentIndexes["Real-Feel Exam"] = 0;
    }

    if (!subjects.length || getTotalQuestions() === 0) throw new Error("No questions available");
  } catch (e) {
    console.error(e);
    showLoadError("Error loading exam.");
    return;
  }

  activeSubject = subjects[0];
  totalDuration = getTotalQuestions() * secondsPerQuestion;
  endTime = Date.now() + totalDuration * 1000;

  try { if (!attemptId) attemptId = generateAttemptId(); } catch (e) { attemptId = String(Date.now()); }
  try { logTestStarted(attemptId, mode, coursesParam || topicId || testNum, getTotalQuestions()); } catch (e) { console.warn(e); }
  saveState();
  render(); startTimer();
}

// ---------- timer ----------
function startTimer() {
  clearInterval(timerInterval);
  if (!endTime) return;
  if (Date.now() >= endTime) { finishExam(true); return; }
  updateTimerDisplay();
  timerInterval = setInterval(tick, 1000);
}
function tick() {
  if (isFinished) return;
  if (Date.now() >= endTime) { clearInterval(timerInterval); finishExam(true); return; }
  updateTimerDisplay();
}
function updateTimerDisplay() {
  const timerEl = document.getElementById("examTimer");
  if (!timerEl || !endTime) return;
  const rem = Math.max(0, Math.ceil((endTime - Date.now()) / 1000));
  const h = Math.floor(rem / 3600), m = Math.floor((rem % 3600) / 60).toString().padStart(2, "0"), s = (rem % 60).toString().padStart(2, "0");
  timerEl.textContent = h > 0 ? `${h}:${m}:${s}` : `${m}:${s}`;
  timerEl.classList.remove("warning", "danger");
  if (totalDuration > 0) {
    const pct = (totalDuration - rem) / totalDuration;
    if (pct >= 0.95) timerEl.classList.add("danger");
    else if (pct >= 0.90) timerEl.classList.add("warning");
  }
}

// ---------- render ----------
function render() {
  if (isFinished) return;
  const qList = questions[activeSubject];
  if (!qList || !qList.length) { showLoadError("No questions to show."); return; }
  const current = currentIndexes[activeSubject] || 0;
  const q = qList[current];
  const ans = answers[q.question_id];
  const isFlagged = flags.includes(q.question_id);

  const tabsHtml = subjects.length > 1 ? `<div class="exam-tabs">${subjects.map(s => `<button class="exam-tab ${s === activeSubject ? 'active' : ''}" data-subject="${htm(s)}">${htm(s)}</button>`).join("")}</div>` : '';

  const opts = Object.keys(q.options).map(k => {
    let cls = "exam-opt";
    if (ans) {
      if (k === ans.selected) cls += " selected";
      if (mode === "practice" && k === q.answer) cls += " correct";
      if (mode === "practice" && k === ans.selected && k !== q.answer) cls += " incorrect";
    }
    return `<button class="${cls}" onclick="selectAnswer('${htm(k)}')" ${ans && mode === 'practice' ? 'disabled' : ''}><div class="opt-letter">${htm(k)}</div><div>${htm(q.options[k])}</div></button>`;
  }).join("");

  let expHtml = "";
  if (mode === "practice" && ans) {
    expHtml = `
      <div class="expl-box" style="margin-top:20px;">
        ${ans.showExplanation ? parseExplanation(q.explanation) : `<button class="btn" style="background:var(--paper); color:var(--ink); border:1px solid var(--grey-line);" onclick="showExp()">Show Explanation</button>`}
      </div>`;
  }

  document.getElementById("examRoot").innerHTML = `
    ${tabsHtml}
    <div class="exam-main">
      <div class="exam-q-info">
        <span>Question ${current + 1} of ${qList.length}</span>
        <span>| Answered: ${getAnsweredCount()}/${getTotalQuestions()}</span>
        <button class="exam-flag-btn ${isFlagged ? 'flagged' : ''}" onclick="toggleFlag()">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"></path><line x1="4" y1="22" x2="4" y2="15"></line></svg>
          ${isFlagged ? 'Flagged' : 'Flag (R)'}
        </button>
      </div>
      <div class="exam-card">
        <div class="exam-q-text">${htm(q.question)}</div>
        <div class="exam-options">${opts}</div>
        ${expHtml}
        <div style="margin-top: 20px; text-align: right;">
          <button class="exam-flag-btn" style="font-size: 0.75rem; color: var(--grey);" onclick="promptReportIssue('${htm(q.question_id)}')">⚠️ Report Issue</button>
        </div>
      </div>
      <div class="exam-actions" style="margin-top:auto">
        <button class="exam-btn exam-btn-prev" onclick="prevQ()" ${current === 0 && activeSubject === subjects[0] ? 'disabled' : ''}>← Prev (P)</button>
        <button class="exam-btn exam-btn-next" onclick="nextQ()">Next (N) →</button>
      </div>
    </div>
    <div class="exam-palette">
      <div class="palette-header"><span>Question Palette</span></div>
      <div class="palette-grid">${qList.map((item, i) => {
        let c = "palette-btn";
        if (i === current) c += " current";
        else if (answers[item.question_id]) c += " answered";
        if (flags.includes(item.question_id)) c += " flagged";
        return `<button class="${c}" onclick="jumpTo(${i})">${i + 1}</button>`;
      }).join("")}</div>
    </div>
  `;

  document.querySelectorAll('.exam-tab').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.subject));
  });
}

function switchTab(sub) { if (!questions[sub]) return; activeSubject = sub; isCatchingSkips = false; saveState(); render(); }
function toggleFlag() {
  const q = questions[activeSubject][currentIndexes[activeSubject]];
  if (flags.includes(q.question_id)) flags = flags.filter(id => id !== q.question_id); else flags.push(q.question_id);
  saveState(); render();
}
function jumpTo(i) {
  const list = questions[activeSubject];
  if (!list || i < 0 || i >= list.length) return;
  currentIndexes[activeSubject] = i; isCatchingSkips = false; saveState(); render();
}

function selectAnswer(k) {
  if (isFinished) return;
  const qList = questions[activeSubject]; if (!qList) return;
  const q = qList[currentIndexes[activeSubject]];
  if (!q || !(k in q.options)) return;
  if (mode === "practice" && answers[q.question_id]) return; // locked once answered
  answers[q.question_id] = { selected: k, isCorrect: k === q.answer, showExplanation: false };
  if (mode === "practice") isCatchingSkips = false;
  saveState(); render();
}
function showExp() {
  const q = questions[activeSubject][currentIndexes[activeSubject]];
  if (!answers[q.question_id]) return;
  answers[q.question_id].showExplanation = true; saveState(); render();
}

function nextQ() {
  const currentIndex = currentIndexes[activeSubject];
  const currentQuestions = questions[activeSubject];
  const isAtAbsoluteEnd = activeSubject === subjects[subjects.length - 1] && currentIndex === currentQuestions.length - 1;

  if (isCatchingSkips || isAtAbsoluteEnd) {
    let targetSub = '', targetIndex = -1;
    const startS = subjects.indexOf(activeSubject);
    for (let s = startS; s < subjects.length; s++) {
      const sub = subjects[s]; const subQs = questions[sub] || [];
      for (let i = 0; i < subQs.length; i++) {
        if (s === startS && i <= currentIndex) continue;
        if (!answers[subQs[i].question_id]) { targetSub = sub; targetIndex = i; break; }
      }
      if (targetSub) break;
    }
    if (!targetSub) {
      for (let s = 0; s <= startS; s++) {
        const sub = subjects[s]; const subQs = questions[sub] || [];
        for (let i = 0; i < subQs.length; i++) {
          if (s === startS && i >= currentIndex) break;
          if (!answers[subQs[i].question_id]) { targetSub = sub; targetIndex = i; break; }
        }
        if (targetSub) break;
      }
    }
    if (targetSub !== '') { switchTab(targetSub); jumpTo(targetIndex); isCatchingSkips = true; showToast("Jumped to next unanswered question"); }
    else { isCatchingSkips = false; handleSubmitClick(); }
    return;
  }

  if (currentIndex < currentQuestions.length - 1) { jumpTo(currentIndex + 1); }
  else {
    const idx = subjects.indexOf(activeSubject);
    if (idx < subjects.length - 1) { switchTab(subjects[idx + 1]); jumpTo(0); }
  }
}

function prevQ() {
  const current = currentIndexes[activeSubject];
  if (current > 0) { jumpTo(current - 1); }
  else {
    const idx = subjects.indexOf(activeSubject);
    if (idx > 0) { const prevSub = subjects[idx - 1]; switchTab(prevSub); jumpTo(questions[prevSub].length - 1); }
  }
  isCatchingSkips = false;
}

function handleSubmitClick() {
  if (isFinished) return;
  const answered = getAnsweredCount();
  const total = getTotalQuestions();
  const minNeeded = getMinAnswered();
  if (answered < minNeeded) { showToast(`You must answer at least ${minNeeded} question${minNeeded === 1 ? '' : 's'} to submit.`); return; }

  openModal(`
    <h2>Submit Exam?</h2>
    <p>You have answered <strong>${answered}</strong> out of <strong>${total}</strong> questions.</p>
    <div class="modal-actions">
      <button class="exam-btn exam-btn-prev" onclick="closeModal()">Cancel</button>
      <button class="exam-btn exam-btn-next" onclick="closeModal(); finishExam(false)">Submit</button>
    </div>`);
}

function parseExplanation(text) {
  if (!text) return "";
  return htm(text).replace(/\[([^\]]+)\]\s*\(([A-Za-z0-9_-]+)#([A-Za-z0-9_-]+)\)/g, function (match, label, tid, hid) {
    const entry = Array.isArray(window.siteIndex) ? window.siteIndex.find(i => i.topic_id === tid) : null;
    if (!entry) return label;
    return `<a href="../${htm(entry.url)}#${hid}" style="color:var(--scrub); font-weight:700;">${label}</a>`;
  });
}

// ---------- results ----------
window.clearResults = function () { lsRemove("algocare_results_state"); };

function finishExam(timedOut, fromRestore = false) {
  if (isFinished) return;
  isFinished = true;
  clearInterval(timerInterval);
  clearState();
  closeModal();
  const calc = document.getElementById('calcModal'); if (calc) calc.classList.remove('open');

  const total = getTotalQuestions(), attempted = getAnsweredCount();
  let totalCorrect = 0;
  const subjectResults = [];
  subjects.forEach(sub => {
    let correct = 0;
    questions[sub].forEach(q => { if (answers[q.question_id] && answers[q.question_id].isCorrect) correct++; });
    totalCorrect += correct;
    subjectResults.push({ sub, correct, total: questions[sub].length });
  });

  if (!fromRestore) {
    try { logTestFinished(attemptId, mode, coursesParam || topicId || testNum, total, attempted, totalCorrect); } catch (e) { console.warn(e); }
  }

  const header = document.querySelector('.exam-header');
  if (header) header.style.display = 'none';

  const subjectHtml = mode === "practice" ? `
    <h3 class="section-title">Subject Breakdown</h3>
    <div class="subject-grid">${subjectResults.map(r => `
      <div class="subject-card">
        <div class="subject-name">${htm(r.sub.replace(/-/g, ' '))}</div>
        <div class="subject-score-row" style="margin-top: 8px;">
          <span class="subject-score-bold" style="font-size: 1.2rem;">${r.correct} <span style="font-size: 0.8rem; color: var(--ink-soft);">/ ${r.total}</span></span>
        </div>
      </div>`).join("")}</div>` : "";

  let reviewHtml = "";
  if (mode === "practice") {
    subjects.forEach(sub => {
      const wrongQs = questions[sub].filter(q => answers[q.question_id] && !answers[q.question_id].isCorrect);
      if (wrongQs.length === 0) return;
      reviewHtml += `<div style="margin-bottom: 24px;"><h3 style="color:var(--ink); text-transform:capitalize; border-bottom:1px solid var(--grey-line); padding-bottom:4px; margin-bottom:12px; font-size:1rem;">${htm(sub.replace(/-/g, ' '))}</h3>`;
      wrongQs.forEach(q => {
        const uAns = answers[q.question_id].selected, cAns = q.answer;
        const entry = Array.isArray(window.siteIndex) ? window.siteIndex.find(i => i.topic_id === q.topic_id) : null;
        const learnMoreBtn = entry ? `<a href="../${htm(entry.url)}" class="learn-more-btn">Study more on this topic →</a>` : '';
        reviewHtml += `<div class="wrong-q-card"><div class="wrong-q-text">${htm(q.question)}</div><div class="ans-line"><span class="ans-yours">Your answer:</span> ${htm(q.options[uAns])}</div><div class="ans-line"><span class="ans-correct">Correct answer:</span> ${htm(q.options[cAns])}</div>${q.explanation ? `<div class="expl-box"><strong style="color:var(--ink);">Explanation:</strong> ${parseExplanation(q.explanation)}</div>` : ''}${learnMoreBtn}</div>`;
      });
      reviewHtml += `</div>`;
    });
    if (!reviewHtml) reviewHtml = `<p style="text-align:center; color:var(--ink-soft); font-size:0.9rem;">You got everything right! No corrections to show.</p>`;
  } else {
    reviewHtml = `<p style="text-align:center; color:var(--ink-soft); font-size:0.9rem;">Answers and explanations are not shown for real-feel exams.</p>`;
  }

  if (!fromRestore) {
    lsSetJSON("algocare_results_state", { subjects, questions, answers, mode, timedOut, search: SEARCH_KEY, prog, attemptId, ts: Date.now() });
  }

  window.shareScore = function () {
    const text = `I scored ${totalCorrect}/${total} on Algocare!`;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => showToast("Score copied!"), () => showToast(text));
    } else { showToast(text); }
  };

  document.getElementById("examRoot").innerHTML = `
    <div class="results-page" style="overflow-y:auto; height:100dvh;">
      <header class="results-header"><h1>Results</h1><div style="display:flex;"><button class="btn-share" onclick="shareScore()">Share</button><a href="../../dashboard.html" onclick="clearResults();" class="btn-home">Home</a></div></header>
      <div class="score-card"><h2>${mode === 'real_feel' ? 'Real-Feel Score' : 'Practice Score'}</h2><div class="score-val">${totalCorrect} <span>/ ${total}</span></div><p style="color:var(--ink-soft); margin:0;">${timedOut ? "Time's up! " : ""}${totalCorrect} correct, ${attempted} attempted, out of ${total} questions</p></div>
      ${subjectHtml}
      <details class="review-section"><summary class="review-summary"><span>Review Incorrect Answers</span><span style="font-size:0.8rem; color:var(--grey);">▼</span></summary><div class="review-content">${reviewHtml}</div></details>
      <div class="feedback-section"><div class="feedback-header">Give Feedback</div><div class="feedback-body" id="feedbackBody"><p style="margin-top:0; font-size:0.9rem; color:var(--ink-soft);">How do you feel about the app?</p><div class="star-row" id="starRow">${[1, 2, 3, 4, 5].map(n => `<button class="star-btn" data-star="${n}">★</button>`).join("")}</div><textarea class="feedback-textarea" id="feedbackText" maxlength="1000" placeholder="Any complaints, suggestions, or bugs?"></textarea><button class="btn-submit-feedback" id="feedbackSubmitBtn" onclick="submitFeedback('${mode}')">Submit Feedback</button></div></div>
    </div>
    <div class="fixed-bottom"><a href="../../dashboard.html" onclick="clearResults();" class="btn-take-another">Back to Dashboard</a></div>
  `;
  setupFeedbackWidget();
}

function setupFeedbackWidget() {
  let selectedStars = 0;
  let submitted = false;
  const stars = document.querySelectorAll('.star-btn');
  stars.forEach(s => {
    s.addEventListener('click', () => {
      selectedStars = parseInt(s.dataset.star, 10);
      stars.forEach(b => b.classList.remove('active'));
      for (let i = 0; i < selectedStars; i++) stars[i].classList.add('active');
    });
  });
  window.submitFeedback = (modeType) => {
    if (submitted) return;
    if (selectedStars === 0) { showToast("Please select a star rating first."); return; }
    submitted = true;
    const btn = document.getElementById('feedbackSubmitBtn'); if (btn) btn.disabled = true;
    const comment = (document.getElementById('feedbackText').value || "").slice(0, 1000);
    try { logReview(modeType, selectedStars, comment); } catch (e) { console.warn(e); }
    document.getElementById('feedbackBody').innerHTML = `<div style="text-align:center; padding:20px;"><p style="color:var(--scrub); font-weight:700;">Thank you!</p><p style="font-size:0.9rem; color:var(--ink-soft);">Your feedback has been saved.</p></div>`;
  };
}

// ---------- calculator ----------
function toggleCalculator() { const c = document.getElementById('calcModal'); if (c) c.classList.toggle('open'); }
let calcExpr = '';
let calcJustEvaluated = false;
function safeMathEval(str) {
  if (!/^[0-9+\-*/(). ]+$/.test(str)) return 'Error';
  const tokens = str.match(/\d+\.?\d*|\.\d+|[+\-*/()]/g);
  if (!tokens) return 'Error';
  let pos = 0;
  const fail = () => { throw new Error("calc"); };
  function expr() { let l = term(); while (tokens[pos] === '+' || tokens[pos] === '-') { const op = tokens[pos++]; const r = term(); l = op === '+' ? l + r : l - r; } return l; }
  function term() { let l = factor(); while (tokens[pos] === '*' || tokens[pos] === '/') { const op = tokens[pos++]; const r = factor(); if (op === '/') { if (r === 0) fail(); l /= r; } else l *= r; } return l; }
  function factor() {
    const t = tokens[pos];
    if (t === undefined) fail();
    if (t === '(') { pos++; const v = expr(); if (tokens[pos] !== ')') fail(); pos++; return v; }
    if (t === '-') { pos++; return -factor(); }
    if (t === '+') { pos++; return factor(); }
    const n = parseFloat(t); if (isNaN(n)) fail(); pos++; return n;
  }
  try {
    const res = expr();
    if (pos !== tokens.length || !isFinite(res)) return 'Error';
    return String(Math.round(res * 1e10) / 1e10);
  } catch (e) { return 'Error'; }
}
function calcInput(val) {
  const display = document.getElementById('calcDisplay'); if (!display) return;
  if (val === 'C') { calcExpr = ''; calcJustEvaluated = false; }
  else if (val === '=') { calcExpr = safeMathEval(calcExpr || '0'); calcJustEvaluated = true; }
  else {
    if (calcExpr === 'Error' || (calcJustEvaluated && /[0-9.(]/.test(val))) calcExpr = '';
    calcJustEvaluated = false;
    calcExpr += val;
  }
  display.textContent = calcExpr || '0';
}

// ---------- report issue ----------
window.promptReportIssue = function (qId) {
  openModal(`
    <h2>Report Issue</h2>
    <p>What is wrong with this question?</p>
    <textarea id="reportReason" maxlength="500" style="width:100%; height:90px; padding:10px; border:1px solid var(--grey-line); border-radius:8px; box-sizing:border-box; font-family:inherit; margin-bottom:16px;"></textarea>
    <div class="modal-actions">
      <button class="exam-btn exam-btn-prev" onclick="closeModal()">Cancel</button>
      <button class="exam-btn exam-btn-next" onclick="submitReport('${htm(qId)}')">Send</button>
    </div>`);
};
window.submitReport = function (qId) {
  const el = document.getElementById("reportReason");
  const reason = el ? el.value.trim().slice(0, 500) : "";
  if (!reason) { showToast("Please describe the problem."); return; }
  try { logQuestionReport(qId, reason); } catch (e) { console.warn(e); }
  closeModal();
  showToast("Thank you! Your report has been submitted.");
};

// ---------- events ----------
window.addEventListener("keydown", (e) => {
  if (isFinished || !subjects.length || document.getElementById("algoModal")) return;
  const tag = e.target && e.target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA") return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const key = e.key.toUpperCase();
  if (["A", "B", "C", "D"].includes(key)) selectAnswer(key);
  else if (key === "N") nextQ();
  else if (key === "P") prevQ();
  else if (key === "R") toggleFlag();
});

document.addEventListener("visibilitychange", () => {
  if (isFinished || !endTime) return;
  if (document.visibilityState === "hidden") { clearInterval(timerInterval); saveState(); }
  else { startTimer(); }
});
window.addEventListener("pagehide", () => { if (!isFinished && endTime) saveState(); });

async function boot() {
  await new Promise(r => setTimeout(r, 200));
  try {
    const user = window.getUser ? window.getUser() : null;
    if (user) {
      const meta = user.user_metadata || {};
      const name = meta.username || (meta.name ? meta.name.split(' ')[0] : (user.email || "").split('@')[0]) || "Student";
      const regNo = String(user.id || "").substring(0, 8).toUpperCase();
      const el = document.getElementById("candidateInfo");
      if (el) el.textContent = `Candidate: ${name} | ${regNo}`;
    }
  } catch (e) { console.log("Auth error:", e); }

  if (paramError) {
    showToast(paramError.msg);
    setTimeout(() => { window.location.href = paramError.to; }, 1500);
    return;
  }
  try { await init(); } catch (e) { console.error(e); showLoadError("Something went wrong loading the exam."); }
}
if (document.readyState === "complete") boot(); else window.addEventListener("load", boot);
