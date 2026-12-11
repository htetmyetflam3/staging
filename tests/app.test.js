import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { JSDOM } from 'jsdom';
const bundle = readFileSync(`site/assets/${readdirSync('site/assets').find(f => f.endsWith('.js'))}`, 'utf8');
function boot(saved, blocked = false) {
  const dom = new JSDOM('<div id="app"></div>', {url:'https://example.test/', runScripts:'outside-only'});
  dom.window.scrollTo = () => {};
  dom.window.confirm = () => true;
  if (saved) dom.window.localStorage.setItem('inner-compass-v1', saved);
  if (blocked) Object.defineProperty(dom.window, 'localStorage', {get:()=>{throw Error('blocked');}});
  dom.window.eval(bundle);
  return dom;
}
const click = (dom, selector) => { const el = dom.window.document.querySelector(selector); assert.ok(el, selector); el.click(); };
test('full 50-question journey, neutral answers, results, review, persistence, and reset', () => {
  const dom = boot();
  click(dom,'[data-action="start"]');
  assert.equal(dom.window.document.querySelector('[data-action="next"]').disabled, true);
  click(dom,'[data-answer="0"]');
  click(dom,'[data-action="next"]');
  const saved = dom.window.localStorage.getItem('inner-compass-v1');
  const restored = boot(saved);
  click(restored,'[data-action="start"]');
  assert.match(restored.window.document.querySelector('.question-number').textContent, /02/);
  restored.window.close();
  for (let i=1;i<50;i++) {
    click(dom,'[data-answer="0"]');
    click(dom,'[data-action="next"]');
  }
  assert.equal(dom.window.document.querySelector('.result-type').textContent,'XXXX');
  assert.equal(dom.window.document.querySelectorAll('.dimension').length,4);
  click(dom,'[data-action="review"]');
  assert.equal(dom.window.document.querySelector('[data-answer="0"]').getAttribute('aria-pressed'),'true');
  click(dom,'[data-action="home"]');
  click(dom,'[data-action="restart"]');
  assert.deepEqual(JSON.parse(dom.window.localStorage.getItem('inner-compass-v1')).answers,{});
  dom.window.close();
});
test('app still works with blocked localStorage', () => {
  const dom = boot(null,true);
  click(dom,'[data-action="start"]');
  click(dom,'[data-answer="2"]');
  assert.match(dom.window.document.querySelector('[role="status"]').textContent,/Storage unavailable/);
  click(dom,'[data-action="next"]');
  assert.match(dom.window.document.querySelector('.question-number').textContent,/02/);
  dom.window.close();
});
