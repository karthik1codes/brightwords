const progressStore = require('../progressStore');
const companionStore = require('./companionStore');
const { analyseSkillProgress } = require('./learnerAnalyzer');
const { createLearningPlan, reviseLearningPlan, newId } = require('./sessionPlanner');
const { generateFromBank, publicExercise } = require('./exerciseBank');
const { evaluateResponse } = require('./responseEvaluator');
const { ACTIVITY_IDS, ACTIVITY_LABELS, validateAgainstSchema, parseToolArguments } = require('./agentSchemas');
const {
  assertActivityAllowed,
  clampDifficulty,
  assertSessionDuration,
  assertTransition,
} = require('./safetyRules');

const TOOL_DEFINITIONS = [
  {
    type: 'function',
    function: {
      name: 'getLearnerProgress',
      description: 'Retrieve aggregate progress and recent verified exercise outcomes for the authenticated learner.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
    permission: 'learner',
    schema: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    function: {
      name: 'getAvailableActivities',
      description: 'List approved learning activities and current parent or educator restrictions.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
    permission: 'learner',
    schema: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    function: {
      name: 'analyseSkillProgress',
      description: 'Analyse verified exercise outcomes with deterministic skill calculations.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
    permission: 'learner',
    schema: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    function: {
      name: 'createLearningPlan',
      description: 'Create a proposed learning session plan. The learner must approve it before the session starts.',
      parameters: {
        type: 'object',
        properties: {
          durationMinutes: { type: 'integer', minimum: 5, maximum: 45 },
        },
      },
    },
    permission: 'learner',
    schema: {
      type: 'object',
      properties: {
        durationMinutes: { type: 'integer', minimum: 5, maximum: 45 },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'generateExercise',
      description: 'Generate the next approved exercise for the current session activity.',
      parameters: {
        type: 'object',
        properties: {
          activity: { type: 'string', enum: ACTIVITY_IDS },
          difficulty: { type: 'integer', minimum: 1, maximum: 5 },
        },
        required: ['activity'],
      },
    },
    permission: 'session',
    schema: {
      type: 'object',
      properties: {
        activity: { type: 'string', enum: ACTIVITY_IDS },
        difficulty: { type: 'integer', minimum: 1, maximum: 5 },
      },
      required: ['activity'],
    },
  },
  {
    type: 'function',
    function: {
      name: 'evaluateResponse',
      description: 'Evaluate a learner response with deterministic checks against stored exercise criteria.',
      parameters: {
        type: 'object',
        properties: {
          response: { type: 'string' },
        },
        required: ['response'],
      },
    },
    permission: 'session',
    schema: {
      type: 'object',
      properties: { response: { type: 'string', maxLength: 500 } },
      required: ['response'],
    },
  },
  {
    type: 'function',
    function: {
      name: 'saveLearningOutcome',
      description: 'Persist a validated exercise outcome for the authenticated learner.',
      parameters: {
        type: 'object',
        properties: {
          exerciseId: { type: 'string' },
          correct: { type: 'boolean' },
          attempts: { type: 'integer', minimum: 1, maximum: 20 },
          durationSeconds: { type: 'integer', minimum: 0, maximum: 3600 },
          hintsUsed: { type: 'integer', minimum: 0, maximum: 10 },
        },
        required: ['exerciseId', 'correct'],
      },
    },
    permission: 'session',
    schema: {
      type: 'object',
      properties: {
        exerciseId: { type: 'string', maxLength: 80 },
        correct: { type: 'boolean' },
        attempts: { type: 'integer', minimum: 1, maximum: 20 },
        durationSeconds: { type: 'integer', minimum: 0, maximum: 3600 },
        hintsUsed: { type: 'integer', minimum: 0, maximum: 10 },
      },
      required: ['exerciseId', 'correct'],
    },
  },
  {
    type: 'function',
    function: {
      name: 'reviseLearningPlan',
      description: 'Revise the remaining session using the latest validated outcome and approved limits.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
    permission: 'session',
    schema: { type: 'object', properties: {} },
  },
  {
    type: 'function',
    function: {
      name: 'getSessionState',
      description: 'Read the current learning session state for the authenticated learner.',
      parameters: {
        type: 'object',
        properties: { sessionId: { type: 'string' } },
      },
    },
    permission: 'learner',
    schema: {
      type: 'object',
      properties: { sessionId: { type: 'string', maxLength: 80 } },
    },
  },
  {
    type: 'function',
    function: {
      name: 'completeLearningSession',
      description: 'Complete the current session after learner confirmation or when planned exercises are finished.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
    permission: 'session',
    schema: { type: 'object', properties: {} },
  },
];

function groqTools() {
  return TOOL_DEFINITIONS.map((tool) => ({ type: tool.type, function: tool.function }));
}

function getTool(name) {
  return TOOL_DEFINITIONS.find((tool) => tool.function.name === name) || null;
}

async function executeTool(name, rawArgs, context) {
  const tool = getTool(name);
  if (!tool) {
    const error = new Error('Unknown tool.');
    error.status = 400;
    throw error;
  }

  const parsed = parseToolArguments(rawArgs);
  const validated = validateAgainstSchema(tool.schema, parsed);
  if (!validated.ok) {
    const error = new Error(validated.error);
    error.status = 400;
    throw error;
  }

  const args = validated.value;
  const { user } = context;
  const settings = context.settings || await companionStore.getSettings(user);

  if (name === 'getLearnerProgress') {
    const progress = await progressStore.read(user);
    const outcomes = await progressStore.listExerciseOutcomes(user, 80);
    return {
      progress: {
        activity_events: progress.activity_events,
        completed_activities: progress.completed_activities,
        practice_minutes: progress.practice_minutes,
        exercise_attempts: progress.exercise_attempts || 0,
        exercise_correct: progress.exercise_correct || 0,
        skill_breakdown: progress.skill_breakdown || {},
      },
      recentOutcomes: outcomes.slice(0, 20).map((item) => ({
        activity: item.activity,
        skill: item.skill,
        difficulty: item.difficulty,
        correct: item.correct,
        attempts: item.attempts,
        hintsUsed: item.hintsUsed,
        timestamp: item.timestamp,
      })),
    };
  }

  if (name === 'getAvailableActivities') {
    return {
      activities: settings.allowedActivities.map((id) => ({ id, label: ACTIVITY_LABELS[id] })),
      restrictions: {
        maxSessionMinutes: settings.maxSessionMinutes,
        minDifficulty: settings.minDifficulty,
        maxDifficulty: settings.maxDifficulty,
        parentApproved: settings.parentApproved,
      },
    };
  }

  if (name === 'analyseSkillProgress') {
    const progress = await progressStore.read(user);
    const outcomes = await progressStore.listExerciseOutcomes(user, 120);
    return analyseSkillProgress(progress, outcomes);
  }

  if (name === 'createLearningPlan') {
    const progress = await progressStore.read(user);
    const outcomes = await progressStore.listExerciseOutcomes(user, 120);
    const analysis = analyseSkillProgress(progress, outcomes);
    const plan = createLearningPlan({
      analysis,
      settings,
      requestedActivities: context.requestedActivities,
      durationMinutes: args.durationMinutes,
    });
    const session = {
      sessionId: plan.sessionId,
      status: 'proposed',
      plan,
      analysis,
      currentActivityIndex: 0,
      currentExercise: null,
      completedExercises: 0,
      outcomes: [],
      hintUsed: false,
      createdAt: new Date().toISOString(),
      learnerApproved: false,
    };
    await companionStore.saveSession(user, session);
    context.session = session;
    await companionStore.logEvent(user, session.sessionId, 'plan_created', 'Learning plan created', {
      activities: plan.sequence,
      estimatedMinutes: plan.estimatedMinutes,
    });
    return { plan, sessionId: session.sessionId, status: session.status };
  }

  const session = context.session || await companionStore.getSession(user, args.sessionId || context.sessionId);
  if (!session && tool.permission === 'session') {
    throw new Error('No active learning session.');
  }

  if (name === 'generateExercise') {
    assertActivityAllowed(args.activity, settings);
    if (!['approved', 'active'].includes(session.status) && session.status !== 'paused') {
      throw new Error('The learner must approve the session before exercises can start.');
    }
    const difficulty = clampDifficulty(args.difficulty || session.plan.activities[session.currentActivityIndex]?.difficulty, settings);
    const exercise = generateFromBank({
      activity: args.activity,
      difficulty,
      sessionId: session.sessionId,
      exerciseIndex: session.completedExercises + 1,
    });
    session.currentExercise = exercise;
    session.hintUsed = false;
    session.status = session.status === 'approved' ? 'active' : session.status;
    await companionStore.saveSession(user, session);
    context.session = session;
    await companionStore.logEvent(user, session.sessionId, 'exercise_generated', 'Exercise generated', {
      activity: exercise.activity,
      difficulty: exercise.difficulty,
      exerciseId: exercise.exerciseId,
    });
    return { exercise: publicExercise(exercise) };
  }

  if (name === 'evaluateResponse') {
    if (!session.currentExercise) throw new Error('There is no exercise to evaluate.');
    const result = await evaluateResponse(session.currentExercise, args.response, settings);
    session.lastEvaluation = result;
    await companionStore.saveSession(user, session);
    await companionStore.logEvent(user, session.sessionId, 'response_evaluated', 'Response evaluated', {
      correct: result.correct,
      evaluator: result.evaluator,
    });
    return result;
  }

  if (name === 'saveLearningOutcome') {
    if (!session.currentExercise || session.currentExercise.exerciseId !== args.exerciseId) {
      throw new Error('Outcome does not match the current exercise.');
    }
    if (!session.lastEvaluation) throw new Error('Evaluate the response before saving.');
    const saved = await progressStore.recordExerciseOutcome(user, {
      exerciseId: session.currentExercise.exerciseId,
      sessionId: session.sessionId,
      activity: session.currentExercise.activity,
      skill: session.currentExercise.skill,
      difficulty: session.currentExercise.difficulty,
      correct: session.lastEvaluation.correct,
      attempts: args.attempts || 1,
      durationSeconds: args.durationSeconds || 0,
      hintsUsed: args.hintsUsed || (session.hintUsed ? 1 : 0),
    });
    session.outcomes.push({
      exerciseId: session.currentExercise.exerciseId,
      correct: session.lastEvaluation.correct,
      skill: session.currentExercise.skill,
    });
    session.completedExercises += 1;
    session.lastSavedExerciseId = session.currentExercise.exerciseId;
    await companionStore.saveSession(user, session);
    await companionStore.logEvent(user, session.sessionId, 'progress_updated', 'Exercise outcome saved', {
      correct: session.lastEvaluation.correct,
      skill: session.currentExercise.skill,
    });
    return { saved: true, progress: saved.progress };
  }

  if (name === 'reviseLearningPlan') {
    const progress = await progressStore.read(user);
    const outcomes = await progressStore.listExerciseOutcomes(user, 120);
    const analysis = analyseSkillProgress(progress, outcomes);
    const remaining = session.plan.activities.slice(session.currentActivityIndex);
    session.plan = reviseLearningPlan(session.plan, {
      analysis,
      settings,
      lastOutcome: session.outcomes[session.outcomes.length - 1],
      remainingActivities: remaining,
    });
    session.analysis = analysis;
    await companionStore.saveSession(user, session);
    await companionStore.logEvent(user, session.sessionId, 'difficulty_adapted', 'Session plan revised', {
      notes: session.plan.revisionNotes || [],
    });
    return { plan: session.plan };
  }

  if (name === 'getSessionState') {
    const current = session || await companionStore.getSession(user, args.sessionId || context.sessionId);
    if (!current) return { session: null };
    return {
      session: {
        sessionId: current.sessionId,
        status: current.status,
        plan: current.plan,
        currentExercise: publicExercise(current.currentExercise),
        completedExercises: current.completedExercises,
        learnerApproved: current.learnerApproved,
      },
    };
  }

  if (name === 'completeLearningSession') {
    assertTransition(session.status === 'approved' ? 'active' : session.status, 'completed');
    session.status = 'completed';
    session.completedAt = new Date().toISOString();
    session.summary = {
      completedExercises: session.completedExercises,
      correct: session.outcomes.filter((item) => item.correct).length,
      message: 'Session complete. You can rest or start another short practice later.',
    };
    await companionStore.saveSession(user, session);
    await companionStore.logEvent(user, session.sessionId, 'session_completed', 'Session completed', session.summary);
    return { sessionId: session.sessionId, summary: session.summary };
  }

  throw new Error('Tool is registered but not implemented.');
}

module.exports = {
  TOOL_DEFINITIONS,
  groqTools,
  getTool,
  executeTool,
  newId,
};
