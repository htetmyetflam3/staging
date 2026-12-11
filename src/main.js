import './style.css';
import { questions } from './questions.js';
import { STORAGE_KEY, loadProgress, score } from './model.js';
const app = document.querySelector('#app');
let initial;
try { initial = loadProgress(window.localStorage); } catch { initial = { answers: {}, index: 0 }; }
let { answers, index } = initial;
let screen = 'home';
let saveFailed = false;
const choices = [
  { value: -2, label: 'Strongly disagree' }, { value: -1, label: 'Disagree' },
  { value: 0, label: 'Neutral' }, { value: 1, label: 'Agree' }, { value: 2, label: 'Strongly agree' },
];
const names = { INTJ: 'The independent strategist', INTP: 'The curious thinker', ENTJ: 'The purposeful organizer', ENTP: 'The possibility explorer', INFJ: 'The thoughtful idealist', INFP: 'The reflective dreamer', ENFJ: 'The encouraging guide', ENFP: 'The imaginative connector', ISTJ: 'The steady planner', ISFJ: 'The considerate supporter', ESTJ: 'The practical organizer', ESFJ: 'The welcoming collaborator', ISTP: 'The hands-on problem solver', ISFP: 'The observant creator', ESTP: 'The adaptable doer', ESFP: 'The spontaneous enthusiast' };
const count = () => Object.keys(answers).length;
function save() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ answers, index })); saveFailed = false; }
  catch { saveFailed = true; }
}
function header() { return `<header><a class="brand" href="#" data-action="home" aria-label="Inner Compass home"><span class="brand-icon">✳</span> inner compass<span class="brand-dot">.</span></a><span class="header-note"><span class="status-dot"></span> A little clarity, a little you</span></header>`; }
function footer() { return `<footer><span>A moment of reflection. Not a definition.</span><span>Made for curious minds <span aria-hidden="true">↗</span></span></footer>`; }
function home() {
  return `<main class="home"><section class="hero"><div class="eyebrow"><span></span> THE PERSONALITY EXPLORER</div><h1>Get to know<br>your kind of <em>different.</em></h1><p class="intro">Why do some things energize you, while others wear you out? Discover the patterns that make you, you.</p><div class="hero-actions"><button class="primary" data-action="start">${count() === 50 ? 'See your results' : count() ? 'Continue your journey' : 'Find my personality'} <span>↗</span></button><span class="time">About 8–10 minutes<br><strong>No sign-up. Just you.</strong></span></div>${count() ? `<p class="resume">${count()} of 50 answers saved on this device. <button class="text-button" data-action="restart">Start fresh</button></p>` : ''}<div class="hero-facts"><span>✓ 50 original questions</span><span>✓ Private by design</span><span>✓ Always free</span></div></section><section class="art" aria-label="An abstract compass illustration"><div class="art-grid"></div><span class="art-top">THERE’S NO ONE ELSE<br>QUITE LIKE YOU.</span><div class="orbit orbit-one"></div><div class="orbit orbit-two"></div><div class="compass"><span class="direction north">N</span><span class="direction east">E</span><span class="direction south">S</span><span class="direction west">W</span><div class="needle"></div><div class="needle-center"></div></div><span class="spark spark-one">✳</span><span class="spark spark-two">✧</span><span class="art-bottom">A NEW PERSPECTIVE<br><strong>starts within.</strong></span><span class="art-number">01 / YOU</span></section><section class="how"><div><span class="eyebrow">LESS LABELING. MORE UNDERSTANDING.</span><h2>A small pause.<br>A fresh perspective.</h2></div><article><span class="step">01</span><h3>Go with your instinct</h3><p>Answer as you really are, not as you think you should be. There are no right answers.</p></article><article><span class="step">02</span><h3>Connect the dots</h3><p>Explore four preference pairs to see the patterns behind your everyday choices.</p></article><article><span class="step">03</span><h3>Take what resonates</h3><p>Get a personal snapshot, not a box to fit into. You’re always more than four letters.</p></article></section><p class="disclaimer">An independent, MBTI-style reflection tool. Not the official MBTI® assessment, a diagnosis, or a scientifically validated test.</p></main>`;
}
function quiz() {
  const q = questions[index];
  return `<main class="quiz"><button class="text-button back-home" data-action="home">← Back to overview</button><div class="quiz-meta"><span class="eyebrow">A LITTLE SELF-DISCOVERY</span><span>${count()} / 50 answered</span></div><div class="progress" role="progressbar" aria-label="Questions answered" aria-valuenow="${count()}" aria-valuemin="0" aria-valuemax="50"><div style="width:${count()*2}%"></div></div><section class="question-card"><span class="question-number">QUESTION ${String(index+1).padStart(2,'0')} <span>/ 50</span></span><h1 id="question-title">${q.text}</h1><p>Think about your usual self, not just today.</p><div class="choices" role="group" aria-labelledby="question-title">${choices.map(c => `<button class="choice ${answers[q.id] === c.value ? 'selected' : ''}" data-answer="${c.value}" aria-pressed="${answers[q.id] === c.value}"><span class="choice-circle">${answers[q.id] === c.value ? '✓' : ''}</span><span>${c.label}</span></button>`).join('')}</div><div class="question-nav"><button class="secondary" data-action="previous" ${index === 0 ? 'disabled' : ''}>← Previous</button><span class="save-note" role="status">${saveFailed ? 'Storage unavailable — keep this tab open' : '✓ Progress saved on this device'}</span><button class="primary" data-action="next" ${!Object.hasOwn(answers,q.id) ? 'disabled' : ''}>${index === 49 ? 'See results' : 'Next question'} →</button></div></section><p class="disclaimer">No right answers. No perfect personality. Just your honest perspective.</p></main>`;
}
function results() {
  const result = score(answers);
  return `<main class="results"><span class="eyebrow">YOUR PERSONALITY SNAPSHOT</span><h1>A little more <em>self-understanding.</em></h1><section class="result-card"><div class="result-heading"><span class="result-type">${result.type}</span><h2>${names[result.type] || 'A balance of perspectives'}</h2><p>Your answers suggest these preferences right now. They can shift with context and experience.</p></div><div class="breakdown">${result.breakdown.map(d => `<div class="dimension"><div class="dimension-labels"><span>${d.labels[0]} <strong>${d.percent}%</strong></span><span><strong>${100-d.percent}%</strong> ${d.labels[1]}</span></div><div class="dimension-bar"><span style="width:${d.percent}%"></span></div><p>${d.description}${d.balanced ? ' · Balanced (X)' : ''}</p></div>`).join('')}</div></section><section class="reflection"><h3>A starting point, not a verdict.</h3><p>Notice which preferences feel familiar. Try sharing your result with someone who knows you well, or reflect on when you prefer the opposite approach. Neither side of any pair is better.</p><p>Percentages show your answer lean, not a probability or a measure of ability. An X means your answers were evenly balanced on that pair.</p></section><div class="result-actions"><button class="primary" data-action="review">Review my answers ↗</button><button class="secondary" data-action="restart">Take it again</button><button class="text-button" data-action="download">Download result ↓</button></div><p class="disclaimer">Independent MBTI-style self-reflection, not an official or validated assessment. Your answers stay in this browser.</p></main>`;
}
function render(focus = false) {
  app.innerHTML = header() + (screen === 'home' ? home() : screen === 'quiz' ? quiz() : results()) + footer();
  if (focus) { const heading = app.querySelector('main h1'); heading.setAttribute('tabindex', '-1'); heading.focus({ preventScroll: true }); window.scrollTo(0,0); }
}
app.addEventListener('click', e => {
  const button = e.target.closest('[data-action], [data-answer]');
  if (!button) return;
  e.preventDefault();
  if (button.hasAttribute('data-answer')) { answers[questions[index].id] = Number(button.dataset.answer); save(); render(); app.querySelector(`[data-answer="${button.dataset.answer}"]`).focus(); return; }
  switch (button.dataset.action) {
    case 'home': screen = 'home'; break;
    case 'start': screen = count() === 50 ? 'results' : 'quiz'; if (screen === 'quiz' && Object.hasOwn(answers, questions[index].id)) index = questions.findIndex(q => !Object.hasOwn(answers,q.id)); break;
    case 'previous': index = Math.max(0,index-1); save(); break;
    case 'next': if (!Object.hasOwn(answers,questions[index].id)) return; if (index < 49) index++; else if (count() === 50) screen = 'results'; else index = questions.findIndex(q => !Object.hasOwn(answers,q.id)); save(); break;
    case 'review': screen = 'quiz'; index = 0; save(); break;
    case 'restart': if (!window.confirm('Clear your saved answers and start a new test?')) return; answers = {}; index = 0; screen = 'quiz'; save(); break;
    case 'download': {
      const result = score(answers);
      const text = `Inner Compass — ${result.type}\n${names[result.type] || 'A balance of perspectives'}\n\n${result.breakdown.map(d => `${d.labels[0]} ${d.percent}% / ${d.labels[1]} ${100-d.percent}%`).join('\n')}\n\nIndependent MBTI-style reflection only; not an official or validated assessment. Percentages describe answer lean, not ability. X means a balanced pair.\n`;
      const url = URL.createObjectURL(new Blob([text], {type:'text/plain'})); const a = document.createElement('a'); a.href = url; a.download = 'inner-compass-result.txt'; a.click(); setTimeout(() => URL.revokeObjectURL(url),1000); return;
    }
  }
  render(true);
});
render();
