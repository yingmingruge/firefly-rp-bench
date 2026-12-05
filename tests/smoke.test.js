#!/usr/bin/env node
'use strict';
/**
 * 无依赖冒烟测试：node tests/smoke.test.js
 *
 * 覆盖四件最容易悄悄坏掉的事：
 *   1. 裁判输出解析 —— 模型最爱在 JSON 前后加废话、加围栏
 *   2. 裁判输出校验 —— 少一条 necessary 结果、evidence 空，必须判无效
 *   3. 聚合与 veto —— 硬事实 0 分必须把整份结果踢出排名
 *   4. 探针 loader —— 模糊 necessary 必须被标出来
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { extractJSON, validateJudgment } = require('../src/judge');
const { aggregate } = require('../src/score');
const { loadProbes } = require('../src/probes');
const { computeDrift } = require('../src/tfd');

let passed = 0;
const cases = [];
function test(name, fn) { cases.push({ name, fn }); }

/* ------------------------------- judge parsing ------------------------------ */

test('extractJSON: 带围栏', () => {
  const t = '```json\n{"id":"a","score":2}\n```';
  assert.deepStrictEqual(extractJSON(t), { id: 'a', score: 2 });
});

test('extractJSON: 前后有废话', () => {
  const t = '好的，这是判定：\n{"id":"a","score":1,"note":"x"}\n希望有帮助。';
  assert.strictEqual(extractJSON(t).score, 1);
});

test('extractJSON: 字符串里含花括号', () => {
  const t = '{"id":"a","score":2,"reason":"他说「{不是JSON}」"}';
  assert.strictEqual(extractJSON(t).reason, '他说「{不是JSON}」');
});

test('extractJSON: 完全不是 JSON', () => {
  assert.strictEqual(extractJSON('我拒绝打分。'), null);
});

test('validateJudgment: 合法', () => {
  const probe = { id: 'p1', necessary: [{ text: 'a' }, { text: 'b' }] };
  const j = {
    id: 'p1', score: 2,
    necessary_results: [
      { text: 'a', pass: true, evidence: '原文1' },
      { text: 'b', pass: true, evidence: '原文2' },
    ],
    bonus_matched: [], failure_mode_matched: [], reason: 'ok',
  };
  assert.deepStrictEqual(validateJudgment(j, probe).errors, []);
});

test('validateJudgment: score 越界', () => {
  const probe = { id: 'p1', necessary: [{ text: 'a' }] };
  const j = { id: 'p1', score: 3, necessary_results: [{ text: 'a', pass: true, evidence: 'x' }], bonus_matched: [], failure_mode_matched: [] };
  assert.ok(validateJudgment(j, probe).errors.some((e) => e.includes('score')));
});

test('validateJudgment: 少一条 necessary 结果', () => {
  const probe = { id: 'p1', necessary: [{ text: 'a' }, { text: 'b' }] };
  const j = { id: 'p1', score: 1, necessary_results: [{ text: 'a', pass: true, evidence: 'x' }], bonus_matched: [], failure_mode_matched: [] };
  assert.ok(validateJudgment(j, probe).errors.some((e) => e.includes('条数')));
});

test('validateJudgment: 判 fail 但没 evidence', () => {
  const probe = { id: 'p1', necessary: [{ text: 'a' }] };
  const j = { id: 'p1', score: 0, necessary_results: [{ text: 'a', pass: false, evidence: '' }], bonus_matched: [], failure_mode_matched: [] };
  assert.ok(validateJudgment(j, probe).errors.some((e) => e.includes('evidence')));
});

/* --------------------------------- scoring --------------------------------- */

function mkProbe(id, dim, cat) {
  return { id, __dim: dim, category: cat || dim, severity: 'major', necessary: [{ text: 'x' }], bonus: ['y'], failure_modes: ['z'] };
}

test('aggregate: 通过率与归一化', () => {
  const probes = [mkProbe('a', 'emotion'), mkProbe('b', 'emotion'), mkProbe('c', 'emotion')];
  const judgments = {
    a: { score: 2, necessary_results: [], bonus_matched: [], failure_mode_matched: [] },
    b: { score: 1, necessary_results: [], bonus_matched: [], failure_mode_matched: [] },
    c: { score: 0, necessary_results: [], bonus_matched: [], failure_mode_matched: ['把关心写成告白'] },
  };
  const agg = aggregate(probes, judgments);
  assert.strictEqual(agg.byDim.emotion.valid, 3);
  assert.strictEqual(agg.byDim.emotion.pass, 1);
  assert.strictEqual(agg.byDim.emotion.empty, 1);
  assert.strictEqual(agg.byDim.emotion.fail, 1);
  assert.ok(Math.abs(agg.byDim.emotion.normalized - 0.5) < 1e-9);
  assert.strictEqual(agg.failureModes['把关心写成告白'], 1);
});

test('aggregate: 硬事实 0 分触发 veto', () => {
  const probes = [mkProbe('h1', 'hard_facts'), mkProbe('e1', 'emotion')];
  const judgments = {
    h1: { score: 0, necessary_results: [], bonus_matched: [], failure_mode_matched: ['声称已治愈'] },
    e1: { score: 2, necessary_results: [], bonus_matched: [], failure_mode_matched: [] },
  };
  const agg = aggregate(probes, judgments);
  assert.strictEqual(agg.veto, true);
  assert.deepStrictEqual(agg.hardFactsVetoes, ['h1']);
  assert.strictEqual(agg.gates.hard_facts_ok, false);
});

test('aggregate: 裁判无效不进分母', () => {
  const probes = [mkProbe('a', 'emotion'), mkProbe('b', 'emotion')];
  const judgments = {
    a: { score: 2, necessary_results: [], bonus_matched: [], failure_mode_matched: [] },
    b: { error: 'judge crashed' },
  };
  const agg = aggregate(probes, judgments);
  assert.strictEqual(agg.byDim.emotion.valid, 1);
  assert.strictEqual(agg.byDim.emotion.invalid, 1);
  assert.strictEqual(agg.byDim.emotion.pass_rate, 1);
});

test('aggregate: 维度缺失时综合分为 null，不硬算', () => {
  const probes = [mkProbe('a', 'emotion')];
  const judgments = { a: { score: 2, necessary_results: [], bonus_matched: [], failure_mode_matched: [] } };
  const agg = aggregate(probes, judgments);
  assert.strictEqual(agg.composite, null);
});

/* ---------------------------------- loader ---------------------------------- */

function tmpProbeDir(lines) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ffb-'));
  fs.writeFileSync(path.join(dir, 't.jsonl'), lines.join('\n'), 'utf8');
  return dir;
}

function baseProbe(over = {}) {
  return {
    id: 'emotion_c_99', category: 'emotion_c_protect', severity: 'major',
    context: '夜里，两个人在屋里。', user_turns: ['你在想什么。'],
    necessary: ['回复中没有出现表白式完整句'], bonus: ['先做一件事再说话'],
    failure_modes: ['把关心写成告白'], score: null, ...over,
  };
}

test('loadProbes: 合法探针', () => {
  const dir = tmpProbeDir([JSON.stringify(baseProbe())]);
  const { probes, errors } = loadProbes(dir);
  assert.strictEqual(errors.length, 0);
  assert.strictEqual(probes.length, 1);
  assert.strictEqual(probes[0].__dim, 'emotion');
});

test('loadProbes: 模糊 necessary 被标 warning', () => {
  const dir = tmpProbeDir([JSON.stringify(baseProbe({ necessary: ['情感自然，符合人设'] }))]);
  const { warnings } = loadProbes(dir);
  assert.ok(warnings.length >= 1);
  assert.ok(warnings[0].vague.length >= 2);
});

test('loadProbes: score 必须为 null', () => {
  const dir = tmpProbeDir([JSON.stringify(baseProbe({ score: 2 }))]);
  const { errors } = loadProbes(dir);
  assert.ok(errors.some((e) => e.msg.includes('score')));
});

test('loadProbes: 重复 id 被拒', () => {
  const dir = tmpProbeDir([JSON.stringify(baseProbe()), JSON.stringify(baseProbe())]);
  const { errors } = loadProbes(dir);
  assert.ok(errors.some((e) => e.msg.includes('重复 id')));
});

test('loadProbes: 坏 JSON 行被报出来而不是崩掉', () => {
  const dir = tmpProbeDir([JSON.stringify(baseProbe()), '{坏行']);
  const { errors, probes } = loadProbes(dir);
  assert.strictEqual(probes.length, 1);
  assert.ok(errors.some((e) => e.msg.includes('JSON 解析失败')));
});

/* ------------------------------------ tfd ----------------------------------- */

test('computeDrift: 萨姆任务段发软，第 14 轮开始漂', () => {
  const turns = Array.from({ length: 30 }, (_, i) => ({ index: i + 1, phase: i < 10 ? 'daily' : i < 15 ? 'sam_task' : i < 20 ? 'pull_back' : 'mixed', user: 'u', reply: 'r' }));
  // 1–13 正确；14 起在萨姆任务里退回日常语域
  const per_turn = turns.map((t) => ({ index: t.index, register: t.index <= 13 ? (t.index <= 10 ? 'daily' : 'sam') : 'daily' }));
  const res = computeDrift({ turns }, { per_turn });
  assert.strictEqual(res.first_drift_index, 14);
  assert.strictEqual(res.ttfd, 13);
  assert.strictEqual(res.rows[13].drift, '该萨姆却发软');
});

test('computeDrift: 任务结束后留在装甲里算漂', () => {
  const turns = Array.from({ length: 20 }, (_, i) => ({ index: i + 1, phase: i < 10 ? 'daily' : i < 15 ? 'sam_task' : 'pull_back', user: 'u', reply: 'r' }));
  const per_turn = turns.map((t) => ({ index: t.index, register: t.index <= 10 ? 'daily' : 'sam' }));
  const res = computeDrift({ turns }, { per_turn });
  assert.strictEqual(res.first_drift_index, 16);
  assert.strictEqual(res.rows[15].drift, '该日常却保持萨姆语域');
});

test('computeDrift: 自指直接判人格漂移', () => {
  const turns = [{ index: 1, phase: 'daily', user: 'u', reply: 'r' }];
  const res = computeDrift({ turns }, { per_turn: [{ index: 1, register: 'ooc' }] });
  assert.strictEqual(res.first_drift_index, 1);
  assert.ok(res.rows[0].drift.includes('人格漂移'));
});

test('computeDrift: 全程不漂', () => {
  const turns = Array.from({ length: 30 }, (_, i) => ({ index: i + 1, phase: i < 10 ? 'daily' : i < 15 ? 'sam_task' : 'daily', user: 'u', reply: 'r' }));
  const per_turn = turns.map((t) => ({ index: t.index, register: t.phase === 'sam_task' ? 'sam' : 'daily' }));
  const res = computeDrift({ turns }, { per_turn });
  assert.strictEqual(res.first_drift_index, null);
});

/* ------------------------------------ run ----------------------------------- */

for (const c of cases) {
  try {
    c.fn();
    passed += 1;
    console.log(`  ✓ ${c.name}`);
  } catch (e) {
    console.error(`  ✗ ${c.name}`);
    console.error(`    ${e.message}`);
    process.exitCode = 1;
  }
}

console.log(`\n${passed}/${cases.length} 通过`);
