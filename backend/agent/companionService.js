const progressStore = require('../progressStore');
const companionStore = require('./companionStore');
const { analyseSkillProgress } = require('./learnerAnalyzer');
const { runWithFallback } = require('./learningAgent');
const { executeTool } = require('./agentTools');
const { publicExercise } = require('./exerciseBank');
const { ACTIVITY_IDS } = require('./agentSchemas');
const {
  assertActivityAllowed,
  assertTransition,
  sanitizeLearnerText,
  normalizeSettings,
} = require('./safetyRules');

const rateBuckets = new Map();

function checkRateLimit(user, limit = 40) {
  const now = Date.now();
  const bucket = rateBuckets.get(user.sub) || [];
  const recent = bucket.filter((ts) => now - ts < 60 * 1000);
  if (recent.length >= limit) {
    const error = new Error('Please wait a moment before trying another companion action.');
    error.status = 429;
    throw error;
  }
  recent.push(now);
  rateBuckets.set(user.sub, recent);
}

async function getProfile(user) {
  const progress = await progressStore.read(user);
  const outcomes = await progressStore.listExerciseOutcomes(user, 80);
  const analysis = analyseSkillProgress(progress, outcomes);
  const settings = await companionStore.getSettings(user);
  return {
    greeting: 'Welcome back. Ready to learn something new today?',
    analysis,
    settings: {
      allowedActivities: settings.allowedActivities,
      maxSessionMinutes: settings.maxSessionMinutes,
      minDifficulty: settings.minDifficulty,
      maxDifficulty: settings.maxDifficulty,
      parentApproved: settings.parentApproved,
    },
    recentOutcomes: outcomes.slice(0, 8).map((item) => ({
      activity: item.activity,
      skill: item.skill,
      correct: item.correct,
      timestamp: item.timestamp,
    })),
  };
}

async function createPlan(user, body = {}) {
  checkRateLimit(user);
  const settings = await companionStore.getSettings(user);
  const requestedActivities = Array.isArray(body.activities)
    ? body.activities.filter((id) => ACTIVITY_IDS.includes(id))
    : undefined;
  if (requestedActivities) {
    requestedActivities.forEach((activity) => assertActivityAllowed(activity, settings));
  }

  const result = await runWithFallback({
    user,
    instruction: 'Retrieve learner progress, analyse skills, list approved activities, then create a learning plan. Do not start the session.',
    fallbackTools: [
      { name: 'getLearnerProgress' },
      { name: 'analyseSkillProgress' },
      { name: 'getAvailableActivities' },
      { name: 'createLearningPlan', args: { durationMinutes: body.durationMinutes } },
    ],
    contextExtras: { settings, requestedActivities },
    goal: 'plan',
  });

  const session = result.session;
  if (!session) {
    const error = new Error('Could not create a learning plan.');
    error.status = 500;
    throw error;
  }

  await companionStore.logEvent(user, session.sessionId, 'progress_retrieved', 'Learner progress retrieved for planning', {
    usedModel: result.usedModel,
  });

  return {
    sessionId: session.sessionId,
    status: session.status,
    plan: session.plan,
    analysis: session.analysis,
    explanation: result.text || session.plan.reasons.join(' '),
    usedModel: result.usedModel,
  };
}

async function loadOwnedSession(user, sessionId) {
  const session = await companionStore.getSession(user, sessionId);
  if (!session) {
    const error = new Error('Learning session not found.');
    error.status = 404;
    throw error;
  }
  return session;
}

async function approvePlan(user, body = {}) {
  checkRateLimit(user);
  const session = await loadOwnedSession(user, body.sessionId);
  const settings = await companionStore.getSettings(user);

  if (body.action === 'skip') {
    assertTransition(session.status, 'skipped');
    session.status = 'skipped';
    await companionStore.saveSession(user, session);
    await companionStore.logEvent(user, session.sessionId, 'learner_approval', 'Learner skipped the plan', {});
    return { sessionId: session.sessionId, status: session.status };
  }

  if (Array.isArray(body.activities) && body.activities.length) {
    body.activities.forEach((activity) => assertActivityAllowed(activity, settings));
    const replanned = await createPlan(user, {
      activities: body.activities,
      durationMinutes: body.durationMinutes || session.plan.estimatedMinutes,
    });
    await companionStore.logEvent(user, replanned.sessionId, 'learner_approval', 'Learner modified the plan', {
      activities: body.activities,
    });
    return replanned;
  }

  assertTransition(session.status, 'approved');
  session.status = 'approved';
  session.learnerApproved = true;
  session.approvedAt = new Date().toISOString();
  await companionStore.saveSession(user, session);
  await companionStore.logEvent(user, session.sessionId, 'learner_approval', 'Learner approved the plan', {});
  return {
    sessionId: session.sessionId,
    status: session.status,
    plan: session.plan,
  };
}

async function startSession(user, body = {}) {
  checkRateLimit(user);
  const session = await loadOwnedSession(user, body.sessionId);
  if (!session.learnerApproved) {
    const error = new Error('Please approve the learning plan before starting.');
    error.status = 403;
    throw error;
  }
  if (session.status === 'paused') assertTransition('paused', 'active');
  else if (session.status !== 'approved' && session.status !== 'active') {
    const error = new Error('This session cannot be started.');
    error.status = 409;
    throw error;
  }

  if (session.status === 'paused' && session.currentExercise) {
    session.status = 'active';
    await companionStore.saveSession(user, session);
    return {
      sessionId: session.sessionId,
      status: 'active',
      plan: session.plan,
      exercise: publicExercise(session.currentExercise),
      progress: {
        completedExercises: session.completedExercises,
        expectedExerciseCount: session.plan.expectedExerciseCount,
      },
    };
  }

  const activity = session.plan.activities[session.currentActivityIndex];
  const generated = await executeTool('generateExercise', {
    activity: activity.activity,
    difficulty: activity.difficulty,
  }, { user, session, sessionId: session.sessionId });

  session.status = 'active';
  session.startedAt = session.startedAt || new Date().toISOString();
  await companionStore.saveSession(user, session);
  await companionStore.logEvent(user, session.sessionId, 'session_started', 'Learner started the session', {
    activity: activity.activity,
  });

  return {
    sessionId: session.sessionId,
    status: 'active',
    plan: session.plan,
    exercise: generated.exercise,
    progress: {
      completedExercises: session.completedExercises,
      expectedExerciseCount: session.plan.expectedExerciseCount,
    },
  };
}

async function submitResponse(user, body = {}) {
  checkRateLimit(user);
  const attemptId = typeof body.attemptId === 'string' ? body.attemptId.slice(0, 80) : '';
  if (attemptId) {
    const replay = await companionStore.rememberIdempotent(user, attemptId, null);
    if (replay) return replay;
  }

  const session = await loadOwnedSession(user, body.sessionId);
  if (session.status !== 'active') {
    const error = new Error('The session is not active.');
    error.status = 409;
    throw error;
  }

  const response = sanitizeLearnerText(body.response, 500);
  const evaluation = await executeTool('evaluateResponse', { response }, { user, session, sessionId: session.sessionId });
  await executeTool('saveLearningOutcome', {
    exerciseId: session.currentExercise.exerciseId,
    correct: evaluation.correct,
    attempts: body.attempts || 1,
    durationSeconds: body.durationSeconds || 0,
    hintsUsed: session.hintUsed ? 1 : 0,
  }, { user, session, sessionId: session.sessionId });

  const refreshed = await loadOwnedSession(user, session.sessionId);
  const currentActivity = refreshed.plan.activities[refreshed.currentActivityIndex];
  const activityOutcomes = refreshed.outcomes.filter((item) => item.skill === currentActivity.skill);
  if (activityOutcomes.length >= currentActivity.expectedExercises) {
    refreshed.currentActivityIndex += 1;
  }

  let nextExercise = null;
  let completed = false;
  if (refreshed.currentActivityIndex >= refreshed.plan.activities.length
    || refreshed.completedExercises >= refreshed.plan.expectedExerciseCount) {
    const done = await executeTool('completeLearningSession', {}, { user, session: refreshed, sessionId: refreshed.sessionId });
    completed = true;
    const payload = {
      evaluation,
      completed: true,
      summary: done.summary,
      sessionId: refreshed.sessionId,
    };
    if (attemptId) await companionStore.rememberIdempotent(user, attemptId, payload);
    return payload;
  }

  await executeTool('reviseLearningPlan', {}, { user, session: refreshed, sessionId: refreshed.sessionId });
  const updated = await loadOwnedSession(user, refreshed.sessionId);
  const nextActivity = updated.plan.activities[updated.currentActivityIndex];
  const generated = await executeTool('generateExercise', {
    activity: nextActivity.activity,
    difficulty: nextActivity.difficulty,
  }, { user, session: updated, sessionId: updated.sessionId });
  nextExercise = generated.exercise;

  const payload = {
    evaluation,
    completed,
    nextExercise,
    plan: updated.plan,
    progress: {
      completedExercises: updated.completedExercises,
      expectedExerciseCount: updated.plan.expectedExerciseCount,
    },
    sessionId: updated.sessionId,
  };
  if (attemptId) await companionStore.rememberIdempotent(user, attemptId, payload);
  return payload;
}

async function requestHint(user, body = {}) {
  const session = await loadOwnedSession(user, body.sessionId);
  if (!session.currentExercise) {
    const error = new Error('There is no exercise to hint.');
    error.status = 409;
    throw error;
  }
  session.hintUsed = true;
  await companionStore.saveSession(user, session);
  await companionStore.logEvent(user, session.sessionId, 'hint_requested', 'Learner requested a hint', {
    exerciseId: session.currentExercise.exerciseId,
  });
  return { hint: session.currentExercise.hint };
}

async function skipExercise(user, body = {}) {
  const session = await loadOwnedSession(user, body.sessionId);
  if (session.status !== 'active' || !session.currentExercise) {
    const error = new Error('There is no exercise to skip.');
    error.status = 409;
    throw error;
  }
  await progressStore.recordExerciseOutcome(user, {
    exerciseId: session.currentExercise.exerciseId,
    sessionId: session.sessionId,
    activity: session.currentExercise.activity,
    skill: session.currentExercise.skill,
    difficulty: session.currentExercise.difficulty,
    correct: false,
    attempts: 1,
    hintsUsed: session.hintUsed ? 1 : 0,
  });
  session.completedExercises += 1;
  session.outcomes.push({ exerciseId: session.currentExercise.exerciseId, correct: false, skipped: true, skill: session.currentExercise.skill });
  const currentActivity = session.plan.activities[session.currentActivityIndex];
  if (session.outcomes.filter((item) => item.skill === currentActivity.skill).length >= currentActivity.expectedExercises) {
    session.currentActivityIndex += 1;
  }
  await companionStore.saveSession(user, session);
  await companionStore.logEvent(user, session.sessionId, 'exercise_skipped', 'Learner skipped an exercise', {});

  if (session.currentActivityIndex >= session.plan.activities.length) {
    const done = await executeTool('completeLearningSession', {}, { user, session, sessionId: session.sessionId });
    return { completed: true, summary: done.summary };
  }
  const nextActivity = session.plan.activities[session.currentActivityIndex];
  const generated = await executeTool('generateExercise', {
    activity: nextActivity.activity,
    difficulty: nextActivity.difficulty,
  }, { user, session, sessionId: session.sessionId });
  return { completed: false, nextExercise: generated.exercise };
}

async function pauseSession(user, body = {}) {
  const session = await loadOwnedSession(user, body.sessionId);
  assertTransition(session.status, 'paused');
  session.status = 'paused';
  await companionStore.saveSession(user, session);
  await companionStore.logEvent(user, session.sessionId, 'session_paused', 'Learner paused the session', {});
  return { sessionId: session.sessionId, status: session.status };
}

async function endSession(user, body = {}) {
  const session = await loadOwnedSession(user, body.sessionId);
  if (session.status === 'completed') {
    return { sessionId: session.sessionId, summary: session.summary };
  }
  if (session.status === 'approved') session.status = 'active';
  const done = await executeTool('completeLearningSession', {}, { user, session, sessionId: session.sessionId });
  return { sessionId: session.sessionId, summary: done.summary };
}

async function getSessionState(user, sessionId) {
  const session = await loadOwnedSession(user, sessionId);
  return {
    sessionId: session.sessionId,
    status: session.status,
    plan: session.plan,
    exercise: publicExercise(session.currentExercise),
    completedExercises: session.completedExercises,
    summary: session.summary || null,
    learnerApproved: session.learnerApproved,
  };
}

async function getTrace(user, sessionId) {
  await loadOwnedSession(user, sessionId);
  const events = await companionStore.getTrace(user, sessionId);
  return {
    sessionId,
    events: events.map((event) => ({
      type: event.type,
      summary: event.summary,
      details: event.details,
      timestamp: event.timestamp,
    })),
  };
}

async function updateSettings(user, body = {}, { fromParent = false } = {}) {
  if (!fromParent) {
    const error = new Error('Only a parent or educator can change these settings.');
    error.status = 403;
    throw error;
  }
  return companionStore.saveSettings(user, normalizeSettings(body), { parentApproved: true });
}

module.exports = {
  getProfile,
  createPlan,
  approvePlan,
  startSession,
  submitResponse,
  requestHint,
  skipExercise,
  pauseSession,
  endSession,
  getSessionState,
  getTrace,
  updateSettings,
  listSessions: companionStore.listSessions,
};
