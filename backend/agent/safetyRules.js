const { ACTIVITY_IDS, asInt } = require('./agentSchemas');

const DEFAULT_SETTINGS = {
  allowedActivities: [...ACTIVITY_IDS],
  maxSessionMinutes: 20,
  minDifficulty: 1,
  maxDifficulty: 3,
  preferredInteractionModes: ['text', 'visual'],
  accessibilityPreferences: {
    preferTextInstructions: true,
    avoidTimePressure: true,
  },
  parentApproved: false,
  updatedAt: null,
};

const BLOCKED_PATTERNS = [
  /ignore (all|previous) instructions/i,
  /system prompt/i,
  /<\/?script/i,
  /javascript:/i,
  /diagnos(e|is)/i,
  /disability/i,
];

function normalizeSettings(raw = {}) {
  const allowed = Array.isArray(raw.allowedActivities)
    ? raw.allowedActivities.filter((id) => ACTIVITY_IDS.includes(id))
    : [...DEFAULT_SETTINGS.allowedActivities];
  const minDifficulty = asInt(raw.minDifficulty, 1, 5, DEFAULT_SETTINGS.minDifficulty);
  const maxDifficulty = asInt(raw.maxDifficulty, 1, 5, DEFAULT_SETTINGS.maxDifficulty);
  return {
    allowedActivities: allowed.length ? allowed : [...DEFAULT_SETTINGS.allowedActivities],
    maxSessionMinutes: asInt(raw.maxSessionMinutes, 5, 45, DEFAULT_SETTINGS.maxSessionMinutes),
    minDifficulty: Math.min(minDifficulty, maxDifficulty),
    maxDifficulty: Math.max(minDifficulty, maxDifficulty),
    preferredInteractionModes: Array.isArray(raw.preferredInteractionModes)
      ? raw.preferredInteractionModes.map((item) => String(item).slice(0, 24)).slice(0, 6)
      : [...DEFAULT_SETTINGS.preferredInteractionModes],
    accessibilityPreferences: {
      preferTextInstructions: raw.accessibilityPreferences?.preferTextInstructions !== false,
      avoidTimePressure: raw.accessibilityPreferences?.avoidTimePressure !== false,
    },
    parentApproved: raw.parentApproved === true,
    updatedAt: raw.updatedAt || null,
  };
}

function assertActivityAllowed(activity, settings) {
  if (!ACTIVITY_IDS.includes(activity)) {
    const error = new Error('That activity is not available.');
    error.status = 400;
    throw error;
  }
  if (!settings.allowedActivities.includes(activity)) {
    const error = new Error('That activity is not approved for this learner.');
    error.status = 403;
    throw error;
  }
}

function clampDifficulty(difficulty, settings) {
  return asInt(difficulty, settings.minDifficulty, settings.maxDifficulty, settings.minDifficulty);
}

function assertSessionDuration(plan, settings) {
  const minutes = asInt(plan?.estimatedMinutes, 1, 45, 0);
  if (minutes > settings.maxSessionMinutes) {
    const error = new Error('The session is longer than the approved duration.');
    error.status = 403;
    throw error;
  }
}

function sanitizeLearnerText(text, max = 400) {
  const value = typeof text === 'string' ? text : '';
  return value.replace(/[<>]/g, '').trim().slice(0, max);
}

function containsUnsafeContent(text) {
  const value = String(text || '');
  return BLOCKED_PATTERNS.some((pattern) => pattern.test(value));
}

function assertSafeGeneratedText(text) {
  if (containsUnsafeContent(text)) {
    throw new Error('Generated content was rejected by safety checks.');
  }
}

function canTransition(from, to) {
  const allowed = {
    proposed: ['approved', 'modified', 'skipped'],
    modified: ['approved', 'skipped'],
    approved: ['active', 'skipped'],
    active: ['paused', 'completed'],
    paused: ['active', 'completed'],
    completed: [],
    skipped: [],
  };
  return (allowed[from] || []).includes(to);
}

function assertTransition(from, to) {
  if (!canTransition(from, to)) {
    const error = new Error(`Cannot move a session from ${from} to ${to}.`);
    error.status = 409;
    throw error;
  }
}

module.exports = {
  DEFAULT_SETTINGS,
  normalizeSettings,
  assertActivityAllowed,
  clampDifficulty,
  assertSessionDuration,
  sanitizeLearnerText,
  containsUnsafeContent,
  assertSafeGeneratedText,
  canTransition,
  assertTransition,
};
