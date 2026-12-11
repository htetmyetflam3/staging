import { questions } from './questions.js';
export const STORAGE_KEY = 'inner-compass-v1';
export const dimensions = [
  { poles: ['E', 'I'], labels: ['Extraversion', 'Introversion'], description: 'Where you tend to find energy' },
  { poles: ['S', 'N'], labels: ['Sensing', 'Intuition'], description: 'How you tend to take in information' },
  { poles: ['T', 'F'], labels: ['Thinking', 'Feeling'], description: 'What you tend to weigh in decisions' },
  { poles: ['J', 'P'], labels: ['Judging', 'Perceiving'], description: 'How you tend to approach daily life' },
];
export function validAnswers(input) {
  if (!input || typeof input !== 'object') return {};
  return Object.fromEntries(questions.filter(q => Number.isInteger(input[q.id]) && input[q.id] >= -2 && input[q.id] <= 2).map(q => [q.id, input[q.id]]));
}
export function score(input) {
  const answers = validAnswers(input);
  const breakdown = dimensions.map(d => {
    let total = 0, count = 0;
    for (const q of questions) {
      if (d.poles.includes(q.pole) && Object.hasOwn(answers, q.id)) {
        total += answers[q.id] * (q.pole === d.poles[0] ? 1 : -1);
        count++;
      }
    }
    const percent = count ? Math.round(50 + total / (count * 2) * 50) : 50;
    return { ...d, percent, balanced: total === 0, letter: total === 0 ? 'X' : d.poles[total > 0 ? 0 : 1] };
  });
  return { type: breakdown.map(d => d.letter).join(''), breakdown };
}
export function loadProgress(storage) {
  try {
    const saved = JSON.parse(storage.getItem(STORAGE_KEY));
    return { answers: validAnswers(saved?.answers), index: Number.isInteger(saved?.index) ? Math.max(0, Math.min(49, saved.index)) : 0 };
  } catch { return { answers: {}, index: 0 }; }
}
