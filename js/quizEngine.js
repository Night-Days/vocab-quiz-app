import { QUESTION_GROUPS, QUESTIONS } from './questions.js';

const OPTION_KEYS = ['A', 'B', 'C', 'D'];

/**
 * Returns a lookup map from groupId to group metadata.
 */
export function getGroupMap(groups = QUESTION_GROUPS) {
  return Object.fromEntries(groups.map((group) => [group.id, group]));
}

/**
 * Fisher-Yates shuffle returning a new array without mutating the input.
 */
export function shuffleArray(items, rng = Math.random) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Filters the question bank by selected group IDs and/or an allowlist of IDs.
 */
export function filterQuestionPool(
  questions = QUESTIONS,
  { selectedGroupIds = null, onlyIds = null } = {}
) {
  const groupSet = selectedGroupIds ? new Set(selectedGroupIds) : null;
  const idSet = onlyIds ? new Set(onlyIds) : null;

  return questions.filter((q) => {
    if (groupSet && !groupSet.has(q.groupId)) return false;
    if (idSet && !idSet.has(q.id)) return false;
    return true;
  });
}

/**
 * Clones a question and optionally shuffles its multiple-choice options,
 * reassigning A/B/C/D keys and updating the canonical answer key.
 */
export function prepareQuestionForQuiz(question, { shuffleOptions = false, rng = Math.random } = {}) {
  if (question.type !== 'choice') {
    return { ...question };
  }

  const baseOptions = question.options.map((opt) => ({ ...opt }));
  const arrangedOptions = shuffleOptions ? shuffleArray(baseOptions, rng) : baseOptions;

  let newAnswerKey = question.answer;
  const remappedOptions = arrangedOptions.map((opt, idx) => {
    const nextKey = OPTION_KEYS[idx];
    if (opt.key === question.answer) {
      newAnswerKey = nextKey;
    }
    return {
      ...opt,
      originalKey: opt.key,
      key: nextKey,
    };
  });

  return {
    ...question,
    options: remappedOptions,
    answer: newAnswerKey,
  };
}

/**
 * Randomly draws `count` questions from `pool` without replacement.
 */
export function drawRandomQuestions(
  pool,
  count,
  { shuffleOptions = false, rng = Math.random } = {}
) {
  if (!Array.isArray(pool) || pool.length === 0) {
    return [];
  }
  const parsedCount = Number.isFinite(count) ? Math.floor(count) : 1;
  const safeCount = Math.max(1, Math.min(parsedCount, pool.length));
  const sampled = shuffleArray(pool, rng).slice(0, safeCount);
  return sampled.map((q) => prepareQuestionForQuiz(q, { shuffleOptions, rng }));
}

/**
 * Normalizes a fill-in-the-blank answer for fair comparison:
 * trims edges, collapses internal spaces, lowercases, and normalizes apostrophes.
 */
export function normalizeBlankAnswer(rawValue) {
  if (typeof rawValue !== 'string') return '';
  return rawValue
    .replace(/[’‘]/g, "'")
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/**
 * Grades a single question against the user's submitted answer.
 */
export function gradeQuestion(question, userAnswer) {
  if (question.type === 'choice') {
    const selectedKey = typeof userAnswer === 'string' ? userAnswer.trim().toUpperCase() : '';
    const isAnswered = selectedKey.length > 0;
    const isCorrect = isAnswered && selectedKey === question.answer;
    const correctOption = question.options.find((opt) => opt.key === question.answer);
    const selectedOption = question.options.find((opt) => opt.key === selectedKey) || null;

    return {
      isAnswered,
      isCorrect,
      userAnswerDisplay: selectedOption ? `${selectedOption.key}. ${selectedOption.text}` : '',
      correctAnswerDisplay: correctOption ? `${correctOption.key}. ${correctOption.text}` : question.answer,
    };
  }

  const normalizedUser = normalizeBlankAnswer(userAnswer);
  const normalizedExpected = normalizeBlankAnswer(question.answer);
  const isAnswered = normalizedUser.length > 0;
  const isCorrect = isAnswered && normalizedUser === normalizedExpected;

  return {
    isAnswered,
    isCorrect,
    userAnswerDisplay: typeof userAnswer === 'string' ? userAnswer.trim() : '',
    correctAnswerDisplay: question.answer,
  };
}

/**
 * Computes overall quiz statistics and per-question evaluation results.
 */
export function gradeSession(sessionQuestions, answersMap = {}) {
  const results = sessionQuestions.map((question) => {
    const userAnswer = answersMap[question.id] ?? '';
    const graded = gradeQuestion(question, userAnswer);
    return {
      question,
      userAnswer,
      ...graded,
    };
  });

  const total = results.length;
  const answeredCount = results.filter((r) => r.isAnswered).length;
  const correctCount = results.filter((r) => r.isCorrect).length;
  const wrongResults = results.filter((r) => !r.isCorrect);
  const wrongCount = results.filter((r) => r.isAnswered && !r.isCorrect).length;
  const unansweredCount = total - answeredCount;
  const accuracy = total > 0 ? Math.round((correctCount / total) * 100) : 0;

  const choiceResults = results.filter((r) => r.question.type === 'choice');
  const blankResults = results.filter((r) => r.question.type === 'blank');

  return {
    total,
    answeredCount,
    correctCount,
    wrongCount,
    unansweredCount,
    accuracy,
    wrongQuestionIds: wrongResults.map((r) => r.question.id),
    breakdown: {
      choice: {
        total: choiceResults.length,
        correct: choiceResults.filter((r) => r.isCorrect).length,
      },
      blank: {
        total: blankResults.length,
        correct: blankResults.filter((r) => r.isCorrect).length,
      },
    },
    results,
  };
}
