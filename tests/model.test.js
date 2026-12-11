import test from 'node:test';
import assert from 'node:assert/strict';
import { questions } from '../src/questions.js';
import { score, validAnswers, loadProgress } from '../src/model.js';
test('50 original questions with unique IDs and balanced direction coverage', () => {
  assert.equal(questions.length, 50);
  assert.equal(new Set(questions.map(q => q.text)).size, 50);
  assert.equal(new Set(questions.map(q => q.id)).size, 50);
  for (const pole of 'EISNTFJP') assert.ok(questions.filter(q => q.pole === pole).length >= 6);
});
test('all neutral is explicitly balanced rather than an arbitrary type', () => {
  const result = score(Object.fromEntries(questions.map(q => [q.id, 0])));
  assert.equal(result.type, 'XXXX');
  assert.ok(result.breakdown.every(d => d.percent === 50 && d.balanced));
});
test('every one of 16 types scores correctly at both extremes', () => {
  for (const a of 'EI') for (const b of 'SN') for (const c of 'TF') for (const d of 'JP') {
    const expected = a+b+c+d;
    const answers = Object.fromEntries(questions.map(q => [q.id, expected.includes(q.pole) ? 2 : -2]));
    assert.equal(score(answers).type, expected);
    assert.ok(score(answers).breakdown.every(d => d.percent === 0 || d.percent === 100));
  }
});
test('invalid answers are discarded without losing neutral responses', () => {
  assert.deepEqual(validAnswers({1:0,2:3,3:'2',4:null,5:-2,100:1}), {1:0,5:-2});
});
test('progress survives round trip and clamps invalid positions', () => {
  assert.deepEqual(loadProgress({getItem:() => JSON.stringify({answers:{1:2},index:1000})}),{answers:{1:2},index:49});
  for (const raw of ['broken', 'null', '{}']) assert.deepEqual(loadProgress({getItem:()=>raw}),{answers:{},index:0});
  assert.deepEqual(loadProgress({getItem:()=>{throw Error('blocked');}}),{answers:{},index:0});
});
