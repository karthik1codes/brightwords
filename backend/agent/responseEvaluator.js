const { sanitizeLearnerText } = require('./safetyRules');

function normalize(value) {
  return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function nextDifficulty(current, correct, settings) {
  if (correct) return Math.min(settings.maxDifficulty, current + 1);
  return Math.max(settings.minDifficulty, current - 1);
}

function evaluateObjective(exercise, rawResponse, settings) {
  const response = sanitizeLearnerText(rawResponse, 500);
  const evaluation = exercise.evaluation || {};
  let correct = false;
  let explanation = '';

  if (evaluation.type === 'exact') {
    correct = normalize(response) === normalize(evaluation.answer);
    explanation = correct
      ? 'That matches the expected answer.'
      : 'That answer does not match the expected one yet.';
  } else if (evaluation.type === 'includes') {
    correct = normalize(response).includes(normalize(evaluation.answer))
      && response.length >= (evaluation.minLength || 1);
    explanation = correct
      ? 'The writing includes the requested target.'
      : 'The writing still needs the requested letter or word.';
  } else if (evaluation.type === 'minWords') {
    const words = response.split(/\s+/).filter(Boolean);
    correct = words.length >= (evaluation.minWords || 4);
    explanation = correct
      ? 'The response has enough detail to count as a completed try.'
      : 'A few more words would complete this try.';
  } else {
    correct = false;
    explanation = 'This exercise needs a clearer evaluation rule.';
  }

  return {
    status: correct ? 'correct' : 'incorrect',
    correct,
    feedback: correct ? 'Nice work. You can continue when you are ready.' : 'Good try. You can use a hint or try a similar exercise.',
    explanation,
    suggestedHint: correct ? '' : (exercise.hint || 'Take another look at the prompt.'),
    recommendedNextDifficulty: nextDifficulty(exercise.difficulty || 1, correct, settings),
    skillTags: [exercise.skill],
    confidence: evaluation.type === 'minWords' || evaluation.type === 'includes' ? 0.7 : 1,
    evaluator: 'deterministic',
    responseLength: response.length,
  };
}

async function evaluateResponse(exercise, rawResponse, settings) {
  if (!exercise || !exercise.evaluation) {
    throw new Error('Exercise evaluation criteria are missing.');
  }
  return evaluateObjective(exercise, rawResponse, settings);
}

module.exports = { evaluateResponse, evaluateObjective, normalize };
