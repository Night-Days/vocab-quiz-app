import { QUESTION_GROUPS, QUESTIONS } from './questions.js';
import {
  drawRandomQuestions,
  filterQuestionPool,
  getGroupMap,
  gradeQuestion,
  gradeSession,
} from './quizEngine.js';

const MISTAKES_STORAGE_KEY = 'vocab_quiz_mistake_ids_v1';
const groupMap = getGroupMap(QUESTION_GROUPS);

const state = {
  activeNav: 'setup', // 'setup' | 'quiz' | 'results' | 'bank' | 'mistakes'
  setup: {
    scope: 'all', // 'all' | 'choice' | 'blank' | 'mistakes' | 'custom'
    selectedGroupIds: new Set(QUESTION_GROUPS.map((g) => g.id)),
    requestedCount: 10,
    mode: 'instant', // 'instant' | 'exam'
    shuffleOptions: false,
    autoNext: false,
  },
  quiz: {
    questions: [],
    currentIndex: 0,
    answers: {},
    checkedIds: new Set(),
    showWordBankMeaning: false,
    startedAt: null,
    elapsedSeconds: 0,
    timerId: null,
    autoNextTimerId: null,
    isMistakeRetry: false,
  },
  results: {
    summary: null,
    filter: 'all', // 'all' | 'wrong' | 'correct'
    elapsedSeconds: 0,
  },
  bank: {
    search: '',
    groupId: 'all',
    showAnswers: true,
  },
  mistakeIds: loadMistakeIds(),
};

// ---------------- Storage Helpers ----------------
function loadMistakeIds() {
  try {
    const raw = localStorage.getItem(MISTAKES_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    const validSet = new Set(QUESTIONS.map((q) => q.id));
    return new Set(parsed.filter((id) => validSet.has(id)));
  } catch {
    return new Set();
  }
}

function saveMistakeIds() {
  try {
    localStorage.setItem(MISTAKES_STORAGE_KEY, JSON.stringify([...state.mistakeIds]));
  } catch {
    // Ignore storage quota / privacy errors
  }
}

function recordOutcomeToMistakeBook(questionId, isCorrect) {
  if (isCorrect) {
    // Keep manual review simple: only add on wrong, don't silently wipe unless user clears or masters?
    // Actually removing from mistake book when answered correctly in a mistake-only practice or keeping?
    // Let's remove from mistake book ONLY if answered correctly during mistake-book practice or keep it clear:
    if (state.quiz.isMistakeRetry) {
      state.mistakeIds.delete(questionId);
      saveMistakeIds();
      updateMistakeCounters();
    }
    return;
  }
  state.mistakeIds.add(questionId);
  saveMistakeIds();
  updateMistakeCounters();
}

// ---------------- Formatting Helpers ----------------
function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatPromptHtml(prompt, blankFillText = '') {
  let html = escapeHtml(prompt);
  html = html.replace(/\[\[(.+?)\]\]/g, '<span class="target-word">$1</span>');
  const displayBlank = blankFillText ? escapeHtml(blankFillText) : '______';
  html = html.replace(/______/g, `<span class="blank-slot">${displayBlank}</span>`);
  return html;
}

function formatDuration(totalSeconds) {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

// ---------------- Pool & Setup Logic ----------------
function getCurrentPool() {
  if (state.setup.scope === 'mistakes') {
    return filterQuestionPool(QUESTIONS, { onlyIds: [...state.mistakeIds] });
  }
  return filterQuestionPool(QUESTIONS, {
    selectedGroupIds: [...state.setup.selectedGroupIds],
  });
}

function updateMistakeCounters() {
  const count = state.mistakeIds.size;
  document.getElementById('nav-mistake-count').textContent = String(count);
  const scopeMistakesBtn = document.getElementById('scope-mistakes-btn');
  if (scopeMistakesBtn) {
    scopeMistakesBtn.textContent = `错题本专项 (${count})`;
    scopeMistakesBtn.disabled = count === 0;
  }
}

function syncScopePresets(scope) {
  state.setup.scope = scope;
  if (scope === 'all') {
    state.setup.selectedGroupIds = new Set(QUESTION_GROUPS.map((g) => g.id));
  } else if (scope === 'choice') {
    state.setup.selectedGroupIds = new Set(
      QUESTION_GROUPS.filter((g) => g.type === 'choice').map((g) => g.id)
    );
  } else if (scope === 'blank') {
    state.setup.selectedGroupIds = new Set(
      QUESTION_GROUPS.filter((g) => g.type === 'blank').map((g) => g.id)
    );
  }
}

function renderSetupView() {
  updateMistakeCounters();

  document.querySelectorAll('[data-scope]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.scope === state.setup.scope);
  });

  const checklistEl = document.getElementById('group-checklist');
  const isMistakeScope = state.setup.scope === 'mistakes';
  checklistEl.innerHTML = QUESTION_GROUPS.map((group) => {
    const groupCount = QUESTIONS.filter((q) => q.groupId === group.id).length;
    const isChecked = !isMistakeScope && state.setup.selectedGroupIds.has(group.id);
    return `
      <label class="group-item ${isChecked ? 'is-checked' : ''}">
        <input type="checkbox" data-group-id="${group.id}" ${isChecked ? 'checked' : ''} ${
          isMistakeScope ? 'disabled' : ''
        } />
        <div class="group-item-meta">
          <span class="group-item-part">${escapeHtml(group.part)}</span>
          <span class="group-item-title">${escapeHtml(group.title)}</span>
          <span class="group-item-count">${groupCount} 题</span>
        </div>
      </label>
    `;
  }).join('');

  const pool = getCurrentPool();
  const maxCount = pool.length;
  const clampedCount = maxCount > 0 ? Math.max(1, Math.min(state.setup.requestedCount, maxCount)) : 0;
  if (maxCount > 0 && state.setup.requestedCount > maxCount) {
    state.setup.requestedCount = maxCount;
  }

  document.getElementById('pool-count-pill').textContent = `已选 ${maxCount} 题`;
  document.getElementById('max-pool-hint').textContent = `（当前范围最多可选 ${maxCount} 题）`;
  document.getElementById('draw-summary-pill').textContent =
    maxCount > 0 ? `随机抽取 ${clampedCount} 题` : '请先选择题目范围';

  const countInput = document.getElementById('question-count-input');
  const countSlider = document.getElementById('question-count-slider');
  countInput.max = String(Math.max(1, maxCount));
  countInput.value = String(maxCount > 0 ? clampedCount : 0);
  countInput.disabled = maxCount === 0;

  countSlider.max = String(Math.max(1, maxCount));
  countSlider.value = String(maxCount > 0 ? clampedCount : 0);
  countSlider.disabled = maxCount === 0;

  document.querySelectorAll('.mini-chip[data-count]').forEach((btn) => {
    const val = btn.dataset.count;
    const isAll = val === 'all';
    const numeric = isAll ? maxCount : Number(val);
    btn.classList.toggle('is-selected', maxCount > 0 && clampedCount === numeric);
    btn.disabled = maxCount === 0 || (!isAll && numeric > maxCount);
  });

  const autoNextCheckbox = document.getElementById('auto-next-checkbox');
  const autoNextRow = document.getElementById('auto-next-row');
  const isInstantMode = state.setup.mode === 'instant';
  autoNextCheckbox.checked = state.setup.autoNext;
  autoNextCheckbox.disabled = !isInstantMode;
  autoNextRow.classList.toggle('is-disabled', !isInstantMode);

  const startBtn = document.getElementById('start-quiz-btn');
  const warningEl = document.getElementById('setup-warning');
  if (maxCount === 0) {
    startBtn.disabled = true;
    startBtn.textContent = '请至少选择一个题库分组';
    warningEl.hidden = false;
    warningEl.textContent =
      state.setup.scope === 'mistakes'
        ? '错题本目前为空，请切换其他范围开始练习。'
        : '当前未勾选任何题目分组，请至少勾选一组。';
  } else {
    startBtn.disabled = false;
    startBtn.textContent = `开始随机抽题测验（${clampedCount} 题）`;
    warningEl.hidden = true;
  }
}

// ---------------- Navigation ----------------
function switchView(viewName) {
  state.activeNav = viewName;
  const views = ['setup', 'quiz', 'results', 'bank', 'mistakes'];
  views.forEach((v) => {
    const el = document.getElementById(`view-${v}`);
    if (el) el.hidden = v !== viewName;
  });

  const activeNavTab = viewName === 'quiz' || viewName === 'results' ? 'setup' : viewName;
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.nav === activeNavTab);
  });

  if (viewName === 'setup') renderSetupView();
  if (viewName === 'bank') renderBankView();
  if (viewName === 'mistakes') renderMistakesView();
}

// ---------------- Quiz Lifecycle ----------------
function clearAutoNextTimer() {
  if (state.quiz.autoNextTimerId !== null) {
    clearTimeout(state.quiz.autoNextTimerId);
    state.quiz.autoNextTimerId = null;
  }
}

function scheduleAutoNext(questionId) {
  clearAutoNextTimer();
  if (state.setup.mode !== 'instant' || !state.setup.autoNext) return;

  state.quiz.autoNextTimerId = setTimeout(() => {
    state.quiz.autoNextTimerId = null;
    if (state.activeNav !== 'quiz') return;
    const currentQ = state.quiz.questions[state.quiz.currentIndex];
    if (!currentQ || currentQ.id !== questionId) return;

    if (state.quiz.currentIndex < state.quiz.questions.length - 1) {
      state.quiz.currentIndex += 1;
      renderQuizView();
    } else {
      finishQuiz();
    }
  }, 1100);
}

function stopQuizTimer() {
  clearAutoNextTimer();
  if (state.quiz.timerId !== null) {
    clearInterval(state.quiz.timerId);
    state.quiz.timerId = null;
  }
}

function startQuizTimer() {
  stopQuizTimer();
  state.quiz.startedAt = Date.now();
  state.quiz.elapsedSeconds = 0;
  const timerEl = document.getElementById('quiz-timer');
  timerEl.textContent = '00:00';

  state.quiz.timerId = setInterval(() => {
    state.quiz.elapsedSeconds = Math.floor((Date.now() - state.quiz.startedAt) / 1000);
    timerEl.textContent = formatDuration(state.quiz.elapsedSeconds);
  }, 1000);
}

function startQuizWithPool(pool, count, { isMistakeRetry = false } = {}) {
  const sampled = drawRandomQuestions(pool, count, {
    shuffleOptions: state.setup.shuffleOptions,
  });
  if (sampled.length === 0) return;

  state.quiz = {
    questions: sampled,
    currentIndex: 0,
    answers: {},
    checkedIds: new Set(),
    showWordBankMeaning: false,
    startedAt: Date.now(),
    elapsedSeconds: 0,
    timerId: null,
    autoNextTimerId: null,
    isMistakeRetry,
  };

  startQuizTimer();
  switchView('quiz');
  renderQuizView();
}

function renderQuizView() {
  const { questions, currentIndex, answers, checkedIds } = state.quiz;
  const total = questions.length;
  const currentQ = questions[currentIndex];
  const group = groupMap[currentQ.groupId];
  const isInstant = state.setup.mode === 'instant';
  const isChecked = isInstant && checkedIds.has(currentQ.id);

  // Top meta bar
  document.getElementById('quiz-progress-text').textContent = `第 ${currentIndex + 1} / ${total} 题`;
  const answeredCount = questions.filter((q) => {
    const val = answers[q.id];
    return typeof val === 'string' && val.trim().length > 0;
  }).length;
  document.getElementById('quiz-answered-text').textContent = `已答 ${answeredCount} / ${total}`;
  document.getElementById('quiz-progress-bar').style.width = `${((currentIndex + 1) / total) * 100}%`;

  const liveScoreEl = document.getElementById('quiz-live-score');
  if (isInstant) {
    let correct = 0;
    let wrong = 0;
    checkedIds.forEach((id) => {
      const q = questions.find((item) => item.id === id);
      if (!q) return;
      const g = gradeQuestion(q, answers[id] ?? '');
      if (g.isCorrect) correct += 1;
      else wrong += 1;
    });
    liveScoreEl.hidden = false;
    liveScoreEl.textContent = `对 ${correct} · 错 ${wrong}`;
  } else {
    liveScoreEl.hidden = true;
  }

  // Question navigator dots
  const navStrip = document.getElementById('question-nav-strip');
  navStrip.innerHTML = questions
    .map((q, idx) => {
      const val = answers[q.id];
      const hasAns = typeof val === 'string' && val.trim().length > 0;
      const classes = ['q-dot'];
      if (idx === currentIndex) classes.push('is-current');
      if (isInstant && checkedIds.has(q.id)) {
        const g = gradeQuestion(q, val ?? '');
        classes.push(g.isCorrect ? 'is-correct' : 'is-wrong');
      } else if (hasAns) {
        classes.push('is-answered');
      }
      return `<button type="button" class="${classes.join(' ')}" data-jump-index="${idx}">${idx + 1}</button>`;
    })
    .join('');

  // Render question card
  const userAnswer = answers[currentQ.id] ?? '';
  const graded = isChecked ? gradeQuestion(currentQ, userAnswer) : null;
  const blankPreview = currentQ.type === 'blank' ? userAnswer.trim() : '';

  let interactionHtml = '';
  if (currentQ.type === 'choice') {
    interactionHtml = `
      <div class="options-list" role="radiogroup" aria-label="选项">
        ${currentQ.options
          .map((opt) => {
            const isSelected = userAnswer === opt.key;
            const classes = ['option-btn'];
            if (isChecked) {
              if (opt.key === currentQ.answer) classes.push('is-correct');
              else if (isSelected) classes.push('is-wrong');
            } else if (isSelected) {
              classes.push('is-selected');
            }
            const meaningHtml = isChecked
              ? `<span class="option-meaning">${escapeHtml(opt.meaning)}</span>`
              : '';
            return `
              <button
                type="button"
                class="${classes.join(' ')}"
                data-option-key="${opt.key}"
                ${isChecked ? 'disabled' : ''}
              >
                <span class="option-main">
                  <span class="option-key">${opt.key}</span>
                  <span>${escapeHtml(opt.text)}</span>
                </span>
                ${meaningHtml}
              </button>
            `;
          })
          .join('')}
      </div>
    `;
  } else {
    const inputClasses = ['blank-input'];
    if (isChecked) {
      inputClasses.push(graded.isCorrect ? 'is-correct' : 'is-wrong');
    }
    const wordBank = group.wordBank || [];
    interactionHtml = `
      <div class="blank-input-wrap">
        <input
          type="text"
          id="blank-answer-input"
          class="${inputClasses.join(' ')}"
          value="${escapeHtml(userAnswer)}"
          placeholder="输入单词或短语（必要时作词形/时态变形）"
          autocomplete="off"
          spellcheck="false"
          ${isChecked ? 'disabled' : ''}
        />
        ${
          isInstant && !isChecked
            ? '<button type="button" id="check-blank-btn" class="primary-btn">提交本题</button>'
            : ''
        }
      </div>

      <div class="word-bank-box">
        <div class="word-bank-head">
          <span>${escapeHtml(group.title)} · 词库参考（点击词语快速填入，再按需变形）</span>
          <button type="button" id="toggle-wb-meaning-btn" class="text-link-btn">
            ${state.quiz.showWordBankMeaning ? '隐藏中文释义' : '显示中文释义'}
          </button>
        </div>
        <div class="word-bank-chips">
          ${wordBank
            .map(
              (item) => `
              <button
                type="button"
                class="bank-chip"
                data-bank-term="${escapeHtml(item.term)}"
                ${isChecked ? 'disabled' : ''}
              >
                <span class="bank-chip-term">${escapeHtml(item.term)}</span>
                ${
                  state.quiz.showWordBankMeaning
                    ? `<span class="bank-chip-meaning">${escapeHtml(item.meaning)}</span>`
                    : ''
                }
              </button>
            `
            )
            .join('')}
        </div>
      </div>
    `;
  }

  let feedbackHtml = '';
  if (isChecked && graded) {
    const autoNextHintHtml =
      state.setup.autoNext && state.quiz.autoNextTimerId !== null
        ? `<span class="auto-next-hint">${
            currentIndex < total - 1 ? '（即将自动进入下一题…）' : '（即将自动查看成绩报告…）'
          }</span>`
        : '';
    feedbackHtml = `
      <div class="feedback-box ${graded.isCorrect ? 'is-correct' : 'is-wrong'}">
        <div class="feedback-status">
          ${
            graded.isCorrect
              ? `回答正确！答案：${escapeHtml(graded.correctAnswerDisplay)}`
              : `回答错误 · 你的作答：${escapeHtml(graded.userAnswerDisplay || '（未作答）')} · 正确答案：${escapeHtml(graded.correctAnswerDisplay)}`
          }${autoNextHintHtml}
        </div>
        <p class="feedback-translation"><strong>中文翻译：</strong>${escapeHtml(currentQ.translation)}</p>
      </div>
    `;
  }

  const cardEl = document.getElementById('question-card');
  cardEl.innerHTML = `
    <div class="q-header">
      <div class="q-tags">
        <span class="q-type-tag">${currentQ.type === 'choice' ? '选择题' : '填空题'}</span>
        <span class="q-group-tag">${escapeHtml(group.part)} · ${escapeHtml(group.title)}（原第 ${currentQ.numberInGroup} 题）</span>
      </div>
    </div>
    <p class="q-instruction">${escapeHtml(group.instruction)}</p>
    <p class="q-prompt">${formatPromptHtml(currentQ.prompt, blankPreview)}</p>
    ${interactionHtml}
    ${feedbackHtml}
  `;

  // Bottom navigation buttons
  document.getElementById('prev-question-btn').disabled = currentIndex === 0;
  const nextBtn = document.getElementById('next-question-btn');
  if (currentIndex === total - 1) {
    nextBtn.textContent = '交卷看报告 →';
  } else {
    nextBtn.textContent = '下一题 →';
  }

  document.getElementById('finish-quiz-btn').textContent =
    isInstant ? '查看成绩报告' : '交卷判分';

  if (currentQ.type === 'blank' && !isChecked) {
    const input = document.getElementById('blank-answer-input');
    if (input) {
      input.focus();
      const len = input.value.length;
      input.setSelectionRange(len, len);
    }
  }
}

function selectChoiceOption(key) {
  const currentQ = state.quiz.questions[state.quiz.currentIndex];
  if (!currentQ || currentQ.type !== 'choice') return;
  if (state.setup.mode === 'instant' && state.quiz.checkedIds.has(currentQ.id)) return;

  state.quiz.answers[currentQ.id] = key;
  if (state.setup.mode === 'instant') {
    state.quiz.checkedIds.add(currentQ.id);
    const graded = gradeQuestion(currentQ, key);
    recordOutcomeToMistakeBook(currentQ.id, graded.isCorrect);
    scheduleAutoNext(currentQ.id);
  }
  renderQuizView();
}

function submitBlankInstant() {
  const currentQ = state.quiz.questions[state.quiz.currentIndex];
  if (!currentQ || currentQ.type !== 'blank') return;
  const input = document.getElementById('blank-answer-input');
  const val = input ? input.value : state.quiz.answers[currentQ.id] ?? '';
  if (!val.trim()) return;

  state.quiz.answers[currentQ.id] = val;
  state.quiz.checkedIds.add(currentQ.id);
  const graded = gradeQuestion(currentQ, val);
  recordOutcomeToMistakeBook(currentQ.id, graded.isCorrect);
  scheduleAutoNext(currentQ.id);
  renderQuizView();
}

function finishQuiz() {
  stopQuizTimer();
  const summary = gradeSession(state.quiz.questions, state.quiz.answers);
  summary.results.forEach((item) => {
    if (item.isAnswered || state.setup.mode === 'exam') {
      // Only log answered-wrong or unanswered-on-submit as mistakes if wrong
      if (!item.isCorrect && item.isAnswered) {
        state.mistakeIds.add(item.question.id);
      } else if (item.isCorrect && state.quiz.isMistakeRetry) {
        state.mistakeIds.delete(item.question.id);
      }
    }
  });
  saveMistakeIds();
  updateMistakeCounters();

  state.results.summary = summary;
  state.results.filter = 'all';
  state.results.elapsedSeconds = state.quiz.elapsedSeconds;

  switchView('results');
  renderResultsView();
}

// ---------------- Results View ----------------
function renderResultsView() {
  const summary = state.results.summary;
  if (!summary) return;

  const heroEl = document.getElementById('results-summary-card');
  const choiceStats = summary.breakdown.choice;
  const blankStats = summary.breakdown.blank;

  heroEl.innerHTML = `
    <div class="score-circle">
      <span class="score-percent">${summary.accuracy}%</span>
      <span class="score-label">正确率</span>
    </div>
    <div>
      <h2 style="margin:0 0 4px;">本次测验成绩报告</h2>
      <p class="muted-text">共抽测 ${summary.total} 题 · 用时 ${formatDuration(state.results.elapsedSeconds)}</p>
      <div class="results-stats">
        <div class="stat-tile">
          <strong style="color:var(--correct);">${summary.correctCount}</strong>
          <span>答对题数</span>
        </div>
        <div class="stat-tile">
          <strong style="color:var(--wrong);">${summary.wrongCount}</strong>
          <span>答错题数</span>
        </div>
        <div class="stat-tile">
          <strong>${summary.unansweredCount}</strong>
          <span>未作答题数</span>
        </div>
        ${
          choiceStats.total > 0
            ? `<div class="stat-tile"><strong>${choiceStats.correct} / ${choiceStats.total}</strong><span>选择题正确</span></div>`
            : ''
        }
        ${
          blankStats.total > 0
            ? `<div class="stat-tile"><strong>${blankStats.correct} / ${blankStats.total}</strong><span>填空题正确</span></div>`
            : ''
        }
      </div>
    </div>
  `;

  document.querySelectorAll('[data-result-filter]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.resultFilter === state.results.filter);
  });

  const retryWrongBtn = document.getElementById('retry-wrong-btn');
  const wrongCountTotal = summary.wrongQuestionIds.length;
  retryWrongBtn.disabled = wrongCountTotal === 0;
  retryWrongBtn.textContent = wrongCountTotal > 0 ? `错题重练 (${wrongCountTotal} 题)` : '全部正确无需重练';

  const filteredResults = summary.results.filter((item) => {
    if (state.results.filter === 'wrong') return !item.isCorrect;
    if (state.results.filter === 'correct') return item.isCorrect;
    return true;
  });

  const listEl = document.getElementById('results-list');
  if (filteredResults.length === 0) {
    listEl.innerHTML = `<div class="card empty-state">当前筛选条件下没有题目。</div>`;
    return;
  }

  listEl.innerHTML = filteredResults
    .map((item, idx) => {
      const q = item.question;
      const group = groupMap[q.groupId];
      const optionsHtml =
        q.type === 'choice'
          ? `<div class="review-options-grid">
              ${q.options
                .map(
                  (opt) =>
                    `<div class="review-option-item ${opt.key === q.answer ? 'is-answer' : ''}">
                      ${opt.key}. ${escapeHtml(opt.text)} —— ${escapeHtml(opt.meaning)}
                    </div>`
                )
                .join('')}
            </div>`
          : '';

      return `
        <article class="card review-card ${item.isCorrect ? 'is-correct' : 'is-wrong'}">
          <div class="review-top">
            <span class="q-group-tag">#${idx + 1} · ${escapeHtml(group.part)} · ${escapeHtml(group.title)}</span>
            <span class="status-pill ${item.isCorrect ? 'is-correct' : 'is-wrong'}">
              ${item.isCorrect ? '正确' : item.isAnswered ? '错误' : '未作答'}
            </span>
          </div>
          <p class="review-prompt">${formatPromptHtml(q.prompt)}</p>
          <div class="review-answers">
            <span>你的作答：<strong>${escapeHtml(item.userAnswerDisplay || '（空）')}</strong></span>
            <span>正确答案：<strong style="color:var(--correct);">${escapeHtml(item.correctAnswerDisplay)}</strong></span>
          </div>
          ${optionsHtml}
          <p class="review-translation"><strong>中文翻译：</strong>${escapeHtml(q.translation)}</p>
        </article>
      `;
    })
    .join('');
}

// ---------------- Bank Browser & Mistakes View ----------------
function renderBankCard(q, showAnswers) {
  const group = groupMap[q.groupId];
  let detailsHtml = '';

  if (q.type === 'choice') {
    detailsHtml = `
      <div class="review-options-grid">
        ${q.options
          .map((opt) => {
            const isAns = showAnswers && opt.key === q.answer;
            return `
              <div class="review-option-item ${isAns ? 'is-answer' : ''}">
                ${opt.key}. ${escapeHtml(opt.text)}${showAnswers ? ` —— ${escapeHtml(opt.meaning)}` : ''}
              </div>
            `;
          })
          .join('')}
      </div>
    `;
  } else if (showAnswers) {
    detailsHtml = `<div class="review-answers"><span>参考答案：<strong style="color:var(--correct);">${escapeHtml(q.answer)}</strong></span></div>`;
  }

  return `
    <article class="card review-card">
      <div class="review-top">
        <span class="q-group-tag">${escapeHtml(group.part)} · ${escapeHtml(group.title)} · 第 ${q.numberInGroup} 题</span>
        <span class="pill">${q.type === 'choice' ? '选择题' : '填空题'}</span>
      </div>
      <p class="review-prompt">${formatPromptHtml(q.prompt)}</p>
      ${detailsHtml}
      ${
        showAnswers
          ? `<p class="review-translation"><strong>中文翻译：</strong>${escapeHtml(q.translation)}</p>`
          : ''
      }
    </article>
  `;
}

function renderBankView() {
  const selectEl = document.getElementById('bank-group-select');
  if (selectEl.options.length === 1) {
    QUESTION_GROUPS.forEach((g) => {
      const opt = document.createElement('option');
      opt.value = g.id;
      opt.textContent = `${g.part} · ${g.title}`;
      selectEl.appendChild(opt);
    });
  }

  const query = state.bank.search.trim().toLowerCase();
  const filtered = QUESTIONS.filter((q) => {
    if (state.bank.groupId !== 'all' && q.groupId !== state.bank.groupId) return false;
    if (!query) return true;
    const haystack = [
      q.prompt,
      q.answer,
      q.translation,
      ...(q.options ? q.options.map((o) => `${o.text} ${o.meaning}`) : []),
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(query);
  });

  const listEl = document.getElementById('bank-list');
  if (filtered.length === 0) {
    listEl.innerHTML = '<div class="card empty-state">没有找到匹配的题目。</div>';
    return;
  }
  listEl.innerHTML = filtered.map((q) => renderBankCard(q, state.bank.showAnswers)).join('');
}

function renderMistakesView() {
  updateMistakeCounters();
  const mistakePool = filterQuestionPool(QUESTIONS, { onlyIds: [...state.mistakeIds] });
  const practiceBtn = document.getElementById('practice-mistakes-btn');
  const clearBtn = document.getElementById('clear-mistakes-btn');
  practiceBtn.disabled = mistakePool.length === 0;
  clearBtn.disabled = mistakePool.length === 0;

  const listEl = document.getElementById('mistakes-list');
  if (mistakePool.length === 0) {
    listEl.innerHTML =
      '<div class="card empty-state">暂无错题记录。开始做题后，答错的题目会自动收录到这里。</div>';
    return;
  }
  listEl.innerHTML = mistakePool.map((q) => renderBankCard(q, true)).join('');
}

// ---------------- Event Listeners ----------------
function bindEvents() {
  // Top navigation
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      stopQuizTimer();
      switchView(btn.dataset.nav);
    });
  });

  // Scope presets
  document.querySelectorAll('[data-scope]').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncScopePresets(btn.dataset.scope);
      renderSetupView();
    });
  });

  // Group checkboxes
  document.getElementById('group-checklist').addEventListener('change', (e) => {
    const input = e.target;
    if (!input.matches('input[data-group-id]')) return;
    const gid = input.dataset.groupId;
    if (input.checked) state.setup.selectedGroupIds.add(gid);
    else state.setup.selectedGroupIds.delete(gid);
    state.setup.scope = 'custom';
    renderSetupView();
  });

  // Question count input & slider
  const countInput = document.getElementById('question-count-input');
  const countSlider = document.getElementById('question-count-slider');

  countInput.addEventListener('input', () => {
    const poolSize = getCurrentPool().length;
    const val = Number(countInput.value);
    if (Number.isFinite(val) && val >= 1) {
      state.setup.requestedCount = Math.min(Math.floor(val), Math.max(1, poolSize));
      countSlider.value = String(state.setup.requestedCount);
      document.getElementById('draw-summary-pill').textContent = `随机抽取 ${state.setup.requestedCount} 题`;
      document.getElementById('start-quiz-btn').textContent = `开始随机抽题测验（${state.setup.requestedCount} 题）`;
    }
  });

  countInput.addEventListener('blur', () => {
    renderSetupView();
  });

  countSlider.addEventListener('input', () => {
    state.setup.requestedCount = Number(countSlider.value) || 1;
    renderSetupView();
  });

  document.querySelectorAll('.mini-chip[data-count]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const poolSize = getCurrentPool().length;
      if (poolSize === 0) return;
      const val = btn.dataset.count;
      state.setup.requestedCount = val === 'all' ? poolSize : Math.min(Number(val), poolSize);
      renderSetupView();
    });
  });

  // Mode radios & setup toggles
  document.querySelectorAll('input[name="quiz-mode"]').forEach((radio) => {
    radio.addEventListener('change', () => {
      if (radio.checked) {
        state.setup.mode = radio.value;
        renderSetupView();
      }
    });
  });

  document.getElementById('shuffle-options-checkbox').addEventListener('change', (e) => {
    state.setup.shuffleOptions = e.target.checked;
  });

  document.getElementById('auto-next-checkbox').addEventListener('change', (e) => {
    state.setup.autoNext = e.target.checked;
  });

  // Start quiz
  document.getElementById('start-quiz-btn').addEventListener('click', () => {
    const pool = getCurrentPool();
    if (pool.length === 0) return;
    startQuizWithPool(pool, state.setup.requestedCount, {
      isMistakeRetry: state.setup.scope === 'mistakes',
    });
  });

  // Quiz interactions (delegated)
  document.getElementById('question-nav-strip').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-jump-index]');
    if (!btn) return;
    clearAutoNextTimer();
    state.quiz.currentIndex = Number(btn.dataset.jumpIndex);
    renderQuizView();
  });

  const questionCard = document.getElementById('question-card');
  questionCard.addEventListener('click', (e) => {
    const optBtn = e.target.closest('[data-option-key]');
    if (optBtn) {
      selectChoiceOption(optBtn.dataset.optionKey);
      return;
    }

    if (e.target.id === 'check-blank-btn') {
      submitBlankInstant();
      return;
    }

    if (e.target.id === 'toggle-wb-meaning-btn') {
      state.quiz.showWordBankMeaning = !state.quiz.showWordBankMeaning;
      renderQuizView();
      return;
    }

    const bankChip = e.target.closest('[data-bank-term]');
    if (bankChip) {
      const currentQ = state.quiz.questions[state.quiz.currentIndex];
      if (!currentQ || (state.setup.mode === 'instant' && state.quiz.checkedIds.has(currentQ.id))) {
        return;
      }
      const term = bankChip.dataset.bankTerm;
      state.quiz.answers[currentQ.id] = term;
      renderQuizView();
    }
  });

  questionCard.addEventListener('input', (e) => {
    if (e.target.id === 'blank-answer-input') {
      const currentQ = state.quiz.questions[state.quiz.currentIndex];
      if (!currentQ) return;
      state.quiz.answers[currentQ.id] = e.target.value;
      const blankSlot = questionCard.querySelector('.blank-slot');
      if (blankSlot) {
        blankSlot.textContent = e.target.value.trim() || '______';
      }
      const answeredCount = state.quiz.questions.filter((q) => {
        const val = state.quiz.answers[q.id];
        return typeof val === 'string' && val.trim().length > 0;
      }).length;
      document.getElementById('quiz-answered-text').textContent =
        `已答 ${answeredCount} / ${state.quiz.questions.length}`;
    }
  });

  questionCard.addEventListener('keydown', (e) => {
    if (e.target.id === 'blank-answer-input' && e.key === 'Enter') {
      e.preventDefault();
      if (state.setup.mode === 'instant') {
        submitBlankInstant();
      } else if (state.quiz.currentIndex < state.quiz.questions.length - 1) {
        state.quiz.currentIndex += 1;
        renderQuizView();
      }
    }
  });

  document.getElementById('prev-question-btn').addEventListener('click', () => {
    clearAutoNextTimer();
    if (state.quiz.currentIndex > 0) {
      state.quiz.currentIndex -= 1;
      renderQuizView();
    }
  });

  document.getElementById('next-question-btn').addEventListener('click', () => {
    clearAutoNextTimer();
    if (state.quiz.currentIndex < state.quiz.questions.length - 1) {
      state.quiz.currentIndex += 1;
      renderQuizView();
    } else {
      finishQuiz();
    }
  });

  document.getElementById('finish-quiz-btn').addEventListener('click', finishQuiz);

  document.getElementById('exit-quiz-btn').addEventListener('click', () => {
    stopQuizTimer();
    switchView('setup');
  });

  // Global keyboard shortcuts during quiz
  document.addEventListener('keydown', (e) => {
    if (state.activeNav !== 'quiz') return;
    const activeTag = document.activeElement?.tagName;
    if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return;

    const currentQ = state.quiz.questions[state.quiz.currentIndex];
    if (!currentQ) return;

    if (e.key === 'ArrowLeft' && state.quiz.currentIndex > 0) {
      e.preventDefault();
      clearAutoNextTimer();
      state.quiz.currentIndex -= 1;
      renderQuizView();
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      clearAutoNextTimer();
      if (state.quiz.currentIndex < state.quiz.questions.length - 1) {
        state.quiz.currentIndex += 1;
        renderQuizView();
      }
    } else if (currentQ.type === 'choice') {
      const keyMap = { '1': 'A', '2': 'B', '3': 'C', '4': 'D', a: 'A', b: 'B', c: 'C', d: 'D' };
      const mapped = keyMap[e.key.toLowerCase()];
      if (mapped) {
        e.preventDefault();
        selectChoiceOption(mapped);
      }
    }
  });

  // Results controls
  document.querySelectorAll('[data-result-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.results.filter = btn.dataset.resultFilter;
      renderResultsView();
    });
  });

  document.getElementById('retry-wrong-btn').addEventListener('click', () => {
    const wrongIds = state.results.summary?.wrongQuestionIds || [];
    if (wrongIds.length === 0) return;
    const pool = filterQuestionPool(QUESTIONS, { onlyIds: wrongIds });
    startQuizWithPool(pool, pool.length, { isMistakeRetry: true });
  });

  document.getElementById('redraw-quiz-btn').addEventListener('click', () => {
    const pool = getCurrentPool();
    if (pool.length === 0) {
      switchView('setup');
      return;
    }
    startQuizWithPool(pool, state.setup.requestedCount, {
      isMistakeRetry: state.setup.scope === 'mistakes',
    });
  });

  document.getElementById('back-to-setup-btn').addEventListener('click', () => {
    switchView('setup');
  });

  // Bank view controls
  document.getElementById('bank-search-input').addEventListener('input', (e) => {
    state.bank.search = e.target.value;
    renderBankView();
  });

  document.getElementById('bank-group-select').addEventListener('change', (e) => {
    state.bank.groupId = e.target.value;
    renderBankView();
  });

  document.getElementById('bank-show-answers').addEventListener('change', (e) => {
    state.bank.showAnswers = e.target.checked;
    renderBankView();
  });

  // Mistakes view controls
  document.getElementById('practice-mistakes-btn').addEventListener('click', () => {
    if (state.mistakeIds.size === 0) return;
    syncScopePresets('mistakes');
    const pool = getCurrentPool();
    startQuizWithPool(pool, Math.min(state.setup.requestedCount, pool.length), {
      isMistakeRetry: true,
    });
  });

  document.getElementById('clear-mistakes-btn').addEventListener('click', () => {
    state.mistakeIds.clear();
    saveMistakeIds();
    renderMistakesView();
    updateMistakeCounters();
  });
}

// ---------------- Init ----------------
bindEvents();
renderSetupView();
