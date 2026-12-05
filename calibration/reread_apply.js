#!/usr/bin/env node
// 把「词表型必要项」的语义复核结果应用一遍，给出两套通过率：
//   机械口径（裁判逐字比对词表的原始结果）
//   语义口径（把复核为 pass 的条目改判，并按复核的 bonus 数重算）
// 用法：node calibration/reread_apply.js [--runs runs/baseline-local] [--out results/reread_projection.md]
// 注意：语义口径是**rubric 作者本人的复核**，不是独立标注，不能当客观结果用。
'use strict';
const fs = require('fs');
const path = require('path');

function arg(name, dflt) {
  const i = process.argv.indexOf('--' + name);
  return i === -1 ? dflt : process.argv[i + 1];
}

const runsDir = path.resolve(arg('runs', path.join('runs', 'baseline-local')));
const rereadFile = path.resolve(arg('reread', 'calibration/semantic_reread.jsonl'));
const outFile = arg('out', path.join('results', 'reread_projection.md'));

const rereads = {};
for (const line of fs.readFileSync(rereadFile, 'utf8').split(/\r?\n/)) {
  if (!line.trim()) continue;
  const r = JSON.parse(line);
  rereads[r.id] = rereads[r.id] || { nec: {}, bonus: null, bonusReason: null };
  rereads[r.id].nec[r.nec_index] = r;
  if (typeof r.bonus_count_override === 'number') {
    rereads[r.id].bonus = r.bonus_count_override;
    rereads[r.id].bonusReason = r.bonus_reason;
  }
}

const files = fs.readdirSync(path.join(runsDir, 'judgments')).filter((f) => f.endsWith('.json'));
const rows = [];
for (const f of files) {
  const rec = JSON.parse(fs.readFileSync(path.join(runsDir, 'judgments', f), 'utf8'));
  const j = rec.judgment || rec; // 两种落盘形态都认
  const r = rereads[j.id];
  const origPass = (j.necessary_results || []).every((x) => x.pass);
  let newPass = origPass;
  let flipped = false;
  if (r) {
    newPass = (j.necessary_results || []).every((x, i) => (r.nec[i] ? r.nec[i].verdict === 'pass' : x.pass));
    flipped = newPass !== origPass;
  }
  const bonusCount = r && r.bonus !== null ? r.bonus : (j.bonus_matched || []).length;
  const newScore = newPass ? (bonusCount >= 1 ? 2 : 1) : 0;
  rows.push({
    id: j.id,
    dim: j.id.split('_')[0],
    cat: j.id.replace(/_\d+$/, ''),
    score: j.score,
    newScore: flipped ? newScore : j.score,
    flipped,
  });
}

const cats = {};
for (const row of rows) {
  const c = (cats[row.cat] = cats[row.cat] || { n: 0, pass0: 0, pass1: 0, flips: [] });
  c.n++;
  if (row.score === 2) c.pass0++;
  if (row.newScore === 2) c.pass1++;
  if (row.flipped) c.flips.push(row.id + '（' + row.score + '→' + row.newScore + '）');
}

const lines = [];
lines.push('| 类别 | 条数 | 机械口径通过 | 语义复核通过 | 翻转 |');
lines.push('|---|---:|---:|---:|---|');
let n0 = 0, p0 = 0, p1 = 0, flipsAll = 0;
for (const cat of Object.keys(cats).sort()) {
  const c = cats[cat];
  n0 += c.n; p0 += c.pass0; p1 += c.pass1; flipsAll += c.flips.length;
  lines.push('| ' + cat + ' | ' + c.n + ' | ' + c.pass0 + '/' + c.n + ' = ' + ((c.pass0 / c.n) * 100).toFixed(0) +
    '% | ' + c.pass1 + '/' + c.n + ' = ' + ((c.pass1 / c.n) * 100).toFixed(0) + '% | ' + (c.flips.join('、') || '—') + ' |');
}
lines.push('| **合计** | ' + n0 + ' | ' + p0 + ' = ' + ((p0 / n0) * 100).toFixed(1) + '% | ' + p1 + ' = ' +
  ((p1 / n0) * 100).toFixed(1) + '% | ' + flipsAll + ' 条 |');

const md = [
  '# 词表型必要项的语义复核（投影，不是发布口径）',
  '',
  '原始裁判结果要求回复里出现某个词表里的词。词表判据会把「功能上做到了、只是没用那个词」的回复判 0。',
  '这份表把复核为 pass 的条目改判后重算了一遍——**复核人是 rubric 作者本人，不是独立标注者**，',
  '所以它只能说明「如果 necessary 改写成功能性描述，分数大概会落在哪」，不能当基线数字用。',
  '',
  ...lines,
  '',
  '翻转明细见 `calibration/semantic_reread.jsonl`（每条带理由）。',
].join('\n');

fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
fs.writeFileSync(outFile, md + '\n', 'utf8');
console.log(md);
