const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const progressStore = require('../progressStore');
const companionStore = require('../agent/companionStore');
const { analyseSkillProgress } = require('../agent/learnerAnalyzer');
const { evaluateObjective } = require('../agent/responseEvaluator');
const { createLearningPlan, reviseLearningPlan } = require('../agent/sessionPlanner');
const { validateAgainstSchema, parseToolArguments } = require('../agent/agentSchemas');
const { assertActivityAllowed, canTransition, normalizeSettings } = require('../agent/safetyRules');
const { executeTool } = require('../agent/agentTools');
const companionService = require('../agent/companionService');

const userA = { sub: 'learner-a', email: 'a@example.com' };
const userB = { sub: 'learner-b', email: 'b@example.com' };

beforeEach(() => {
  progressStore.resetMemoryForTests();
  companionStore.resetCompanionMemoryForTests();
  delete process.env.GROQ_API_KEY;
});

describe('progress and analysis', () => {
  it('does not treat opened activities as mastery', async () => {
    await progressStore.record(userA, { activity: 'Spelling Wizard', action: 'opened' });
    const analysis = analyseSkillProgress(await progressStore.read(userA), []);
    assert.equal(analysis.insufficientData, true);
    assert.equal(analysis.openedActivitiesOnly, true);
  });

  it('does not call a single miss a lasting difficulty', () => {
    const analysis = analyseSkillProgress({}, [{
      skill: 'spelling', activity: 'spelling', correct: false, difficulty: 1, hintsUsed: 0,
    }]);
    assert.equal(analysis.skills[0].observation, 'insufficient-data');
  });

  it('identifies repeated spelling misses after enough attempts', () => {
    const outcomes = Array.from({ length: 5 }, () => ({
      skill: 'spelling', activity: 'spelling', correct: false, difficulty: 2, hintsUsed: 0,
    }));
    const analysis = analyseSkillProgress({}, outcomes);
    assert.equal(analysis.practiceSkills.includes('spelling'), true);
  });
});

describe('evaluation and planning', () => {
  const settings = normalizeSettings({});

  it('evaluates objective spelling answers deterministically', () => {
    const result = evaluateObjective({
      skill: 'spelling',
      difficulty: 1,
      hint: 'Starts with c',
      evaluation: { type: 'exact', answer: 'cat' },
    }, 'Cat', settings);
    assert.equal(result.correct, true);
    assert.equal(result.evaluator, 'deterministic');
  });

  it('creates a cautious introductory plan when history is limited', () => {
    const plan = createLearningPlan({
      analysis: analyseSkillProgress({}, []),
      settings,
    });
    assert.equal(plan.insufficientData, true);
    assert.ok(plan.activities.length >= 1);
    assert.ok(plan.reasons[0].includes('gentle starting'));
  });

  it('lowers difficulty after an incorrect outcome', () => {
    const analysis = analyseSkillProgress({}, []);
    const plan = createLearningPlan({ analysis, settings });
    plan.activities[0].difficulty = 2;
    const revised = reviseLearningPlan(plan, {
      analysis,
      settings,
      lastOutcome: { correct: false, skill: plan.activities[0].skill },
      remainingActivities: plan.activities,
    });
    assert.ok(revised.activities[0].difficulty <= 2);
  });
});

describe('safety and tools', () => {
  it('rejects unapproved activities', () => {
    const settings = normalizeSettings({ allowedActivities: ['phonics'] });
    assert.throws(() => assertActivityAllowed('spelling', settings), /not approved/);
  });

  it('rejects malformed tool arguments', () => {
    assert.throws(() => parseToolArguments('{bad'), /Malformed/);
    const result = validateAgainstSchema({
      type: 'object',
      properties: { activity: { type: 'string', enum: ['spelling'] } },
      required: ['activity'],
    }, { activity: 12 });
    assert.equal(result.ok, false);
  });

  it('does not allow illegal session transitions', () => {
    assert.equal(canTransition('proposed', 'active'), false);
    assert.equal(canTransition('approved', 'active'), true);
  });

  it('keeps learner records isolated', async () => {
    await progressStore.recordExerciseOutcome(userA, {
      activity: 'spelling', skill: 'spelling', difficulty: 1, correct: true,
    });
    const other = await progressStore.listExerciseOutcomes(userB);
    assert.equal(other.length, 0);
  });
});

describe('companion workflow', () => {
  it('creates, approves, starts, evaluates, and persists a session without Groq', async () => {
    const plan = await companionService.createPlan(userA, {});
    assert.equal(plan.status, 'proposed');
    assert.equal(plan.usedModel, false);

    await companionService.approvePlan(userA, { sessionId: plan.sessionId, action: 'approve' });
    const started = await companionService.startSession(userA, { sessionId: plan.sessionId });
    assert.equal(started.status, 'active');
    assert.ok(started.exercise.exerciseId);

    const stored = await companionStore.getSession(userA, plan.sessionId);
    const answer = stored.currentExercise.evaluation.answer || 'A kind animal found a friend today.';
    const result = await companionService.submitResponse(userA, {
      sessionId: plan.sessionId,
      response: stored.currentExercise.inputType === 'text' && !stored.currentExercise.evaluation.answer
        ? 'A kind animal found a friend today.'
        : answer,
      attemptId: 'attempt-1',
    });
    assert.equal(typeof result.evaluation.correct, 'boolean');

    const outcomes = await progressStore.listExerciseOutcomes(userA);
    assert.ok(outcomes.length >= 1);

    const replay = await companionService.submitResponse(userA, {
      sessionId: plan.sessionId,
      response: 'ignored',
      attemptId: 'attempt-1',
    });
    assert.deepEqual(replay.evaluation, result.evaluation);

    const trace = await companionService.getTrace(userA, plan.sessionId);
    assert.ok(trace.events.some((event) => event.type === 'plan_created'));
    assert.ok(trace.events.some((event) => event.details?.fallback === true || event.type === 'tool_executed'));
  });

  it('respects a rejected plan', async () => {
    const plan = await companionService.createPlan(userA, {});
    const skipped = await companionService.approvePlan(userA, { sessionId: plan.sessionId, action: 'skip' });
    assert.equal(skipped.status, 'skipped');
  });

  it('rejects an unapproved activity on the backend', async () => {
    await companionStore.saveSettings(userA, { allowedActivities: ['phonics'] }, { parentApproved: true });
    await assert.rejects(
      () => companionService.createPlan(userA, { activities: ['spelling'] }),
      /not approved/,
    );
  });

  it('does not execute unknown or malformed tools', async () => {
    await assert.rejects(() => executeTool('dropDatabase', {}, { user: userA }), /Unknown tool/);
    await assert.rejects(
      () => executeTool('generateExercise', '{', { user: userA, session: { status: 'approved' } }),
      /Malformed/,
    );
  });

  it('preserves both updates when progress writes overlap', async () => {
    await Promise.all([
      progressStore.record(userA, { activity: 'Phonics Fun', action: 'opened' }),
      progressStore.record(userA, { activity: 'Spelling Wizard', action: 'opened' }),
    ]);
    const progress = await progressStore.read(userA);
    assert.equal(progress.activity_events, 2);
  });
});
