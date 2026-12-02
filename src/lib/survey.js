// The end-of-pilot survey. Kept in code so the questions are versioned with the portal.
export const SURVEY_ID = 'pilot-2027';
export const SURVEY = [
  { id: 'overall', type: 'scale', label: 'Overall, how useful was the online training?', options: ['Not useful', 'A little', 'Useful', 'Very useful', 'Excellent'] },
  { id: 'animations', type: 'scale', label: 'How much did the animations help you understand where to be and what to call?', options: ['Not at all', 'A little', 'Quite a lot', 'A great deal'] },
  { id: 'check', type: 'scale', label: 'How fair did the Community check feel?', options: ['Unfair', 'A bit unfair', 'Fair', 'Very fair'] },
  { id: 'ready', type: 'scale', label: 'How ready do you feel to umpire a game?', options: ['Not ready', 'A bit nervous', 'Mostly ready', 'Ready'] },
  { id: 'recommend', type: 'scale', label: 'Would you recommend it to a new umpire?', options: ['No', 'Probably not', 'Maybe', 'Probably', 'Definitely'] },
  { id: 'best', type: 'text', label: 'What was most useful?' },
  { id: 'change', type: 'text', label: 'What would you change or add?' },
];

export function validateAnswers(answers) {
  const out = {};
  for (const q of SURVEY) {
    const v = answers ? answers[q.id] : undefined;
    if (q.type === 'scale') {
      const n = Number(v);
      if (!(Number.isInteger(n) && n >= 1 && n <= q.options.length)) return { error: `Please answer: "${q.label}"` };
      out[q.id] = n;
    } else {
      const s = String(v ?? '').trim();
      if (s.length > 2000) return { error: 'One of your answers is too long.' };
      out[q.id] = s;
    }
  }
  return { answers: out };
}
