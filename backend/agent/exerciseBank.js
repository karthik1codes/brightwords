const SPELLING = {
  1: ['cat', 'sun', 'hat', 'dog', 'map', 'bed'],
  2: ['frog', 'plant', 'smile', 'green', 'cloud', 'bread'],
  3: ['garden', 'pencil', 'friend', 'window', 'orange', 'school'],
  4: ['because', 'animal', 'morning', 'picture', 'together'],
  5: ['important', 'beautiful', 'remember', 'different'],
};

const PHONICS = {
  1: ['A', 'B', 'C', 'M', 'S', 'T'],
  2: ['D', 'F', 'G', 'L', 'N', 'P'],
  3: ['E', 'I', 'O', 'U', 'H', 'R'],
  4: ['J', 'K', 'V', 'W', 'Y'],
  5: ['Q', 'X', 'Z'],
};

const READING = {
  1: {
    title: 'The Red Ball',
    text: 'Sam has a red ball. He rolls it to Kim. Kim rolls it back. They laugh and play.',
    question: 'What colour is the ball?',
    choices: ['Red', 'Blue', 'Green'],
    answer: 'Red',
  },
  2: {
    title: 'Rainy Walk',
    text: 'Nina put on her yellow boots. She jumped in two puddles. Then she went home for cocoa.',
    question: 'What did Nina put on?',
    choices: ['Yellow boots', 'A red hat', 'Green gloves'],
    answer: 'Yellow boots',
  },
  3: {
    title: 'The Lost Kite',
    text: 'Ben flew his kite at the park. The wind grew stronger and the string broke. Ben found the kite in a tree.',
    question: 'Where did Ben find the kite?',
    choices: ['In a tree', 'In the river', 'On a roof'],
    answer: 'In a tree',
  },
};

function pick(list, seed) {
  return list[Math.abs(seed) % list.length];
}

function hashSeed(text) {
  return String(text || '').split('').reduce((sum, ch) => sum + ch.charCodeAt(0), 0);
}

function generateFromBank({ activity, difficulty, sessionId, exerciseIndex }) {
  const level = Math.max(1, Math.min(5, difficulty || 1));
  const seed = hashSeed(`${sessionId}:${activity}:${exerciseIndex}:${level}`);
  const exerciseId = `ex_${activity}_${exerciseIndex}_${seed.toString(16)}`;

  if (activity === 'spelling') {
    const word = pick(SPELLING[level] || SPELLING[1], seed);
    return {
      exerciseId,
      activity,
      skill: 'spelling',
      difficulty: level,
      prompt: 'Listen or look at the clue, then type the word.',
      display: `The word has ${word.length} letters and starts with ${word[0].toUpperCase()}.`,
      speakText: word,
      inputType: 'text',
      hint: `The first letter is ${word[0].toUpperCase()}.`,
      evaluation: { type: 'exact', answer: word },
    };
  }

  if (activity === 'phonics') {
    const letter = pick(PHONICS[level] || PHONICS[1], seed);
    const choices = [letter, pick(PHONICS[1], seed + 3), pick(PHONICS[2] || PHONICS[1], seed + 7)]
      .filter((item, index, arr) => arr.indexOf(item) === index)
      .slice(0, 3);
    if (!choices.includes(letter)) choices[0] = letter;
    return {
      exerciseId,
      activity,
      skill: 'letter-sound',
      difficulty: level,
      prompt: `Which letter makes the first sound in this clue?`,
      display: `Find the letter ${letter}.`,
      speakText: letter,
      inputType: 'choice',
      choices,
      hint: `Look for the letter ${letter}.`,
      evaluation: { type: 'exact', answer: letter },
    };
  }

  if (activity === 'memory') {
    const items = ['dog', 'star', 'apple', 'kite'];
    const answer = pick(items, seed);
    return {
      exerciseId,
      activity,
      skill: 'memory',
      difficulty: level,
      prompt: 'Remember the word, then choose it from the list.',
      display: `Remember this word: ${answer}`,
      speakText: `Remember the word ${answer}`,
      inputType: 'choice',
      choices: items,
      hint: `The word begins with ${answer[0]}.`,
      evaluation: { type: 'exact', answer },
      hideDisplayAfterMs: 2500,
    };
  }

  if (activity === 'reading') {
    const story = READING[Math.min(level, 3)] || READING[1];
    return {
      exerciseId,
      activity,
      skill: 'reading-comprehension',
      difficulty: level,
      prompt: story.question,
      display: `${story.title}. ${story.text}`,
      speakText: story.text,
      inputType: 'choice',
      choices: story.choices,
      hint: 'Read the story once more and look for the detail the question asks about.',
      evaluation: { type: 'exact', answer: story.answer },
    };
  }

  if (activity === 'writing') {
    const target = level <= 2 ? 'A' : 'circle';
    return {
      exerciseId,
      activity,
      skill: 'writing',
      difficulty: level,
      prompt: `Type a short line that includes the ${target === 'A' ? 'letter A' : 'word circle'}.`,
      display: `Practice writing: include "${target}".`,
      speakText: `Write a short line that includes ${target}.`,
      inputType: 'text',
      hint: `Try writing the ${target} clearly in your sentence.`,
      evaluation: { type: 'includes', answer: target, minLength: 3 },
    };
  }

  return {
    exerciseId,
    activity: 'stories',
    skill: 'storytelling',
    difficulty: level,
    prompt: 'Write two short sentences about a kind animal.',
    display: 'Story starter: A kind animal found a friend.',
    speakText: 'Write two short sentences about a kind animal.',
    inputType: 'text',
    hint: 'Say who the animal is and what happened next.',
    evaluation: { type: 'minWords', minWords: 6 },
  };
}

function publicExercise(exercise) {
  if (!exercise) return null;
  const { evaluation, ...safe } = exercise;
  return {
    ...safe,
    evaluationType: evaluation?.type || 'exact',
  };
}

module.exports = { generateFromBank, publicExercise, SPELLING, PHONICS, READING };
