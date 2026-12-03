import test from 'node:test';
import assert from 'node:assert/strict';

import { QUESTION_GROUPS, QUESTIONS } from '../js/questions.js';
import {
  drawRandomQuestions,
  filterQuestionPool,
  gradeQuestion,
  gradeSession,
  normalizeBlankAnswer,
} from '../js/quizEngine.js';

test('question bank has 80 valid questions across 8 groups', () => {
  assert.equal(QUESTION_GROUPS.length, 8);
  assert.equal(QUESTIONS.length, 80);

  const ids = new Set();
  const choiceQuestions = QUESTIONS.filter((q) => q.type === 'choice');
  const blankQuestions = QUESTIONS.filter((q) => q.type === 'blank');

  assert.equal(choiceQuestions.length, 60);
  assert.equal(blankQuestions.length, 20);

  for (const group of QUESTION_GROUPS) {
    const inGroup = QUESTIONS.filter((q) => q.groupId === group.id);
    assert.equal(inGroup.length, 10, `Group ${group.id} should have 10 questions`);
  }

  for (const q of QUESTIONS) {
    assert.ok(!ids.has(q.id), `Duplicate id: ${q.id}`);
    ids.add(q.id);
    assert.ok(q.prompt.trim().length > 0);
    assert.ok(q.translation.trim().length > 0);

    if (q.type === 'choice') {
      assert.equal(q.options.length, 4);
      const optionKeys = q.options.map((o) => o.key);
      assert.deepEqual(optionKeys, ['A', 'B', 'C', 'D']);
      assert.ok(optionKeys.includes(q.answer), `Invalid answer key on ${q.id}`);
      if (q.groupId === 'mc-6') {
        assert.match(q.prompt, /\[\[.+?\]\]/, `Group 6 question ${q.id} should mark target word`);
      }
    } else {
      assert.ok(q.answer.trim().length > 0);
    }
  }
});

test('filterQuestionPool filters by groupIds and onlyIds', () => {
  const onlyChoice = filterQuestionPool(QUESTIONS, {
    selectedGroupIds: ['mc-1', 'mc-2'],
  });
  assert.equal(onlyChoice.length, 20);
  assert.ok(onlyChoice.every((q) => q.type === 'choice'));

  const specific = filterQuestionPool(QUESTIONS, {
    onlyIds: ['mc-1-1', 'fb-2-10'],
  });
  assert.equal(specific.length, 2);
});

test('drawRandomQuestions samples without replacement and preserves answer accuracy when shuffling options', () => {
  const drawn = drawRandomQuestions(QUESTIONS, 15, { shuffleOptions: true });
  assert.equal(drawn.length, 15);
  const uniqueIds = new Set(drawn.map((q) => q.id));
  assert.equal(uniqueIds.size, 15);

  for (const q of drawn) {
    if (q.type === 'choice') {
      const original = QUESTIONS.find((item) => item.id === q.id);
      const originalCorrectText = original.options.find((o) => o.key === original.answer).text;
      const newCorrectText = q.options.find((o) => o.key === q.answer).text;
      assert.equal(newCorrectText, originalCorrectText);
    }
  }

  const clamped = drawRandomQuestions(QUESTIONS.slice(0, 5), 25);
  assert.equal(clamped.length, 5);
});

test('gradeQuestion and gradeSession handle choice, blank normalization, and unanswered items', () => {
  assert.equal(normalizeBlankAnswer('  TEEMS   with '), 'teems with');

  const mc = QUESTIONS.find((q) => q.id === 'mc-1-1'); // answer B. elicit
  assert.equal(gradeQuestion(mc, 'b').isCorrect, true);
  assert.equal(gradeQuestion(mc, 'A').isCorrect, false);
  assert.equal(gradeQuestion(mc, '').isAnswered, false);

  const fb = QUESTIONS.find((q) => q.id === 'fb-1-7'); // answer: teems with
  assert.equal(gradeQuestion(fb, '  Teems   WITH ').isCorrect, true);
  assert.equal(gradeQuestion(fb, 'teem with').isCorrect, false);

  const session = gradeSession([mc, fb], {
    [mc.id]: 'B',
    [fb.id]: 'teem with',
  });
  assert.equal(session.total, 2);
  assert.equal(session.answeredCount, 2);
  assert.equal(session.correctCount, 1);
  assert.equal(session.wrongCount, 1);
  assert.equal(session.accuracy, 50);
  assert.deepEqual(session.wrongQuestionIds, [fb.id]);
});
