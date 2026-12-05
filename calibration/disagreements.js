#!/usr/bin/env node
// 人工标签与裁判结果的分歧清单。用法：
//   node calibration/disagreements.js [--runs runs/baseline-local] [--labels calibration/labels.jsonl]
// 输出每条的分歧与未分歧，末尾打一致率。只读，不改任何文件。

'use strict';
const fs = require('fs');
const path = require('path');

function arg(name, dflt) {
  const i = process.argv.indexOf('--' + name);
  return i === -1 ? dflt : process.argv[i + 1];
}

const runsDir = arg('runs', path.join('runs', 'baseline-local'));
const labelsFile = arg('labels', path.join('calibration', 'labels.jsonl'));
const probesDir = arg('probes', 'probes');

const labels = fs.readFileSync(labelsFile, 'utf8')
  .split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));

const probes = {};
for (const f of fs.readdirSync(probesDir)) {
  if (!f.endsWith('.jsonl')) continue;
  for (const line of fs.readFileSync(path.join(probesDir, f), 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const p = JSON.parse(line);
    probes[p.id] = p;
  }
}

function readJson(dir, id) {
  const f = path.join(dir, id + '.json');
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null;
}

const rows = [];
for (const l of labels) {
  const j = readJson(path.join(runsDir, 'judgments'), l.id);
  const r = readJson(path.join(runsDir, 'replies'), l.id);
  if (!j) { rows.push({ id: l.id, human: l.human, judge: null, note: '裁判缺失' }); continue; }
  rows.push({
    id: l.id,
    human: l.human,
    judge: j.score,
    agree: j.score === l.human,
    humanReason: l.human_reason,
    judgeReason: j.reason,
    failed: (j.necessary_results || []).filter((x) => !x.pass).map((x) => ({ text: x.text, evidence: x.evidence })),
    reply: r ? r.reply : null,
    probe: probes[l.id] || null,
  });
}

const missing = rows.filter((r) => r.judge === null);
const scored = rows.filter((r) => r.judge !== null);
const agree = scored.filter((r) => r.agree);
const exact = scored.length ? agree.length / scored.length : 0;
const within1 = scored.length
  ? scored.filter((r) => Math.abs(r.judge - r.human) <= 1).length / scored.length
  : 0;

for (const r of rows) {
  if (r.judge === null) { console.log('— ' + r.id + ' 裁判结果缺失'); continue; }
  const mark = r.agree ? '  ' : '≠ ';
  console.log(mark + r.id + '  人工 ' + r.human + ' / 裁判 ' + r.judge);
  if (!r.agree) {
    console.log('    人工：' + r.humanReason);
    console.log('    裁判：' + r.judgeReason);
    if (r.reply) console.log('    回复：' + r.reply);
    for (const f of r.failed) console.log('    不过的必要项：' + f.text + '｜证据：' + f.evidence);
  }
}

console.log('');
console.log('条目 ' + labels.length + ' / 有裁判 ' + scored.length + (missing.length ? ' / 缺裁判 ' + missing.length : ''));
console.log('完全一致 ' + agree.length + '/' + scored.length + ' = ' + (exact * 100).toFixed(1) + '%');
console.log('允许差 1 分 ' + scored.filter((r) => Math.abs(r.judge - r.human) <= 1).length + '/' + scored.length + ' = ' + (within1 * 100).toFixed(1) + '%');

const byDim = {};
for (const r of scored) {
  const dim = r.id.split('_')[0];
  byDim[dim] = byDim[dim] || { n: 0, ok: 0 };
  byDim[dim].n++;
  if (r.agree) byDim[dim].ok++;
}
console.log('');
for (const k of Object.keys(byDim)) {
  const d = byDim[k];
  console.log(k + '：' + d.ok + '/' + d.n + ' = ' + ((d.ok / d.n) * 100).toFixed(0) + '%');
}

const strict = scored.filter((r) => r.judge < r.human).length;
const loose = scored.filter((r) => r.judge > r.human).length;
console.log('');
console.log('裁判偏严 ' + strict + ' 条 / 偏松 ' + loose + ' 条 / 一致 ' + agree.length + ' 条');

if (exact < 0.7) console.log('\n[警告] 一致率低于 70%，按 README 的约定应先改 rubric 再报数。');
process.exit(missing.length ? 1 : 0);
