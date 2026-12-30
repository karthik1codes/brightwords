const crypto = require('crypto');
const { ACTIVITY_LABELS, ACTIVITY_SKILL } = require('./agentSchemas');
const { activityForSkill } = require('./learnerAnalyzer');
const { clampDifficulty, assertActivityAllowed, assertSessionDuration } = require('./safetyRules');

function newId(prefix) {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

function pickActivities(analysis, settings) {
  const allowed = settings.allowedActivities;
  if (analysis.insufficientData) {
    return allowed.slice(0, 3);
  }

  const recommended = [];
  for (const skill of analysis.practiceSkills) {
    const activity = activityForSkill(skill);
    if (activity && allowed.includes(activity) && !recommended.includes(activity)) {
      recommended.push(activity);
    }
  }
  for (const activity of allowed) {
    if (recommended.length >= 3) break;
    if (!recommended.includes(activity)) recommended.push(activity);
  }
  return recommended.slice(0, 3);
}

function reasonFor(activity, analysis) {
  if (analysis.insufficientData) {
    return `${ACTIVITY_LABELS[activity]} is a gentle starting activity while we learn what feels comfortable.`;
  }
  const skill = ACTIVITY_SKILL[activity];
  if (analysis.practiceSkills.includes(skill)) {
    return `Recent ${ACTIVITY_LABELS[activity]} exercises needed extra practice, so this session includes similar work with support.`;
  }
  if (analysis.consistentSkills.includes(skill)) {
    return `${ACTIVITY_LABELS[activity]} has been going well, so a slightly more challenging set can keep it interesting.`;
  }
  return `${ACTIVITY_LABELS[activity]} helps keep a balanced mix of skills.`;
}

function difficultyFor(activity, analysis, settings) {
  const skill = ACTIVITY_SKILL[activity];
  const report = analysis.skills.find((item) => item.skill === skill);
  let difficulty = settings.minDifficulty;
  if (report && report.observation === 'consistent') difficulty = Math.min(settings.maxDifficulty, (report.lastDifficulty || 1) + 1);
  if (report && report.observation === 'needs-practice') difficulty = Math.max(settings.minDifficulty, (report.lastDifficulty || 2) - 1);
  return clampDifficulty(difficulty, settings);
}

function createLearningPlan({ analysis, settings, requestedActivities, durationMinutes }) {
  const selected = (requestedActivities && requestedActivities.length
    ? requestedActivities
    : pickActivities(analysis, settings)
  ).filter((activity) => settings.allowedActivities.includes(activity));

  if (!selected.length) {
    const error = new Error('No approved activities are available for a learning session.');
    error.status = 403;
    throw error;
  }

  selected.forEach((activity) => assertActivityAllowed(activity, settings));

  const estimatedMinutes = Math.min(
    settings.maxSessionMinutes,
    Math.max(5, durationMinutes || selected.length * 5),
  );
  const activities = selected.map((activity, index) => ({
    activity,
    label: ACTIVITY_LABELS[activity],
    skill: ACTIVITY_SKILL[activity],
    sequence: index + 1,
    difficulty: difficultyFor(activity, analysis, settings),
    estimatedMinutes: Math.max(3, Math.round(estimatedMinutes / selected.length)),
    expectedExercises: analysis.insufficientData ? 3 : 4,
    reason: reasonFor(activity, analysis),
  }));

  const plan = {
    sessionId: newId('ses'),
    objectives: analysis.insufficientData
      ? ['Try a short mix of approved activities', 'Collect a first set of exercise results']
      : analysis.practiceSkills.length
        ? ['Practise skills that recently needed extra support', 'Keep the session encouraging and short']
        : ['Keep practising a balanced mix of skills'],
    activities,
    sequence: activities.map((item) => item.activity),
    estimatedMinutes,
    difficulty: Math.round(activities.reduce((sum, item) => sum + item.difficulty, 0) / activities.length),
    expectedExerciseCount: activities.reduce((sum, item) => sum + item.expectedExercises, 0),
    reasons: activities.map((item) => item.reason),
    adaptationRules: [
      'If several answers in a row are correct, difficulty may rise by one step within approved limits.',
      'If answers are missed, offer a hint or a slightly simpler exercise.',
      'A single missed answer is not treated as a lasting difficulty.',
    ],
    insufficientData: analysis.insufficientData,
    parentApprovedSettings: settings.parentApproved === true,
  };

  assertSessionDuration(plan, settings);
  return plan;
}

function reviseLearningPlan(plan, { analysis, settings, lastOutcome, remainingActivities }) {
  const next = {
    ...plan,
    activities: (remainingActivities || plan.activities).map((item) => ({ ...item })),
    revisedAt: new Date().toISOString(),
    revisionNotes: [],
  };

  if (lastOutcome && lastOutcome.correct === false) {
    const current = next.activities[0];
    if (current) {
      current.difficulty = clampDifficulty(current.difficulty - 1, settings);
      current.reason = 'The last exercise was tricky, so the next one will be a little simpler and include a hint if needed.';
      next.revisionNotes.push(current.reason);
    }
  } else if (lastOutcome && lastOutcome.correct === true && analysis.consistentSkills.includes(lastOutcome.skill)) {
    const current = next.activities[0];
    if (current) {
      current.difficulty = clampDifficulty(current.difficulty + 1, settings);
      current.reason = 'Recent answers have been steady, so the next exercise can be a small step up.';
      next.revisionNotes.push(current.reason);
    }
  }

  next.difficulty = next.activities[0]?.difficulty || plan.difficulty;
  return next;
}

module.exports = { createLearningPlan, reviseLearningPlan, newId, pickActivities };
