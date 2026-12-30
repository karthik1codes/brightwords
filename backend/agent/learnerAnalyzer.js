const { ACTIVITY_SKILL, ACTIVITY_IDS } = require('./agentSchemas');

const THRESHOLDS = {
  minAttemptsForTrend: 4,
  recentWindow: 6,
  supportAccuracy: 0.6,
  strongAccuracy: 0.85,
};

function accuracy(correct, attempts) {
  if (!attempts) return null;
  return Math.round((correct / attempts) * 1000) / 1000;
}

function trendFromRecent(recent = []) {
  if (recent.length < THRESHOLDS.minAttemptsForTrend) return 'insufficient-data';
  const window = recent.slice(-THRESHOLDS.recentWindow);
  const mid = Math.ceil(window.length / 2);
  const first = window.slice(0, mid);
  const second = window.slice(mid);
  const avg = (arr) => arr.reduce((sum, n) => sum + n, 0) / arr.length;
  const delta = avg(second) - avg(first);
  if (delta >= 0.2) return 'improving';
  if (delta <= -0.2) return 'needs-support';
  return 'steady';
}

function analyseSkillProgress(progress, outcomes = []) {
  const skills = {};
  for (const outcome of outcomes) {
    const skill = outcome.skill;
    if (!skills[skill]) {
      skills[skill] = { attempts: 0, correct: 0, hintsUsed: 0, recent: [], lastDifficulty: outcome.difficulty || 1 };
    }
    skills[skill].attempts += 1;
    if (outcome.correct) skills[skill].correct += 1;
    skills[skill].hintsUsed += outcome.hintsUsed || 0;
    skills[skill].recent.push(outcome.correct ? 1 : 0);
    skills[skill].lastDifficulty = outcome.difficulty || skills[skill].lastDifficulty;
  }

  const skillReports = Object.entries(skills).map(([skill, data]) => {
    const skillAccuracy = accuracy(data.correct, data.attempts);
    const trend = trendFromRecent(data.recent);
    let observation = 'insufficient-data';
    if (data.attempts >= THRESHOLDS.minAttemptsForTrend) {
      if (skillAccuracy < THRESHOLDS.supportAccuracy || trend === 'needs-support') observation = 'needs-practice';
      else if (skillAccuracy >= THRESHOLDS.strongAccuracy && trend !== 'needs-support') observation = 'consistent';
      else observation = 'developing';
    }
    return {
      skill,
      attempts: data.attempts,
      correct: data.correct,
      accuracy: skillAccuracy,
      hintsUsed: data.hintsUsed,
      lastDifficulty: data.lastDifficulty,
      trend,
      observation,
    };
  });

  const insufficientData = outcomes.length < THRESHOLDS.minAttemptsForTrend;
  const practiceSkills = skillReports.filter((item) => item.observation === 'needs-practice');
  const consistentSkills = skillReports.filter((item) => item.observation === 'consistent');

  const activityCounts = {};
  for (const id of ACTIVITY_IDS) activityCounts[id] = 0;
  for (const outcome of outcomes) {
    if (activityCounts[outcome.activity] !== undefined) activityCounts[outcome.activity] += 1;
  }

  return {
    insufficientData,
    totalExercises: outcomes.length,
    overallAccuracy: accuracy(
      outcomes.filter((item) => item.correct).length,
      outcomes.length,
    ),
    skills: skillReports,
    practiceSkills: practiceSkills.map((item) => item.skill),
    consistentSkills: consistentSkills.map((item) => item.skill),
    activityCounts,
    openedActivitiesOnly: (progress?.activity_events || 0) > 0 && outcomes.length === 0,
    thresholds: THRESHOLDS,
    notes: insufficientData
      ? 'There is not enough exercise history yet for a reliable skill assessment.'
      : 'Observations are based on recorded exercise results, not on how many activities were opened.',
  };
}

function activityForSkill(skill) {
  const match = Object.entries(ACTIVITY_SKILL).find(([, value]) => value === skill);
  return match ? match[0] : null;
}

module.exports = { analyseSkillProgress, activityForSkill, THRESHOLDS, accuracy, trendFromRecent };
