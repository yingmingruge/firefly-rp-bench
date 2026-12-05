#!/usr/bin/env node
// 扫「词表型 necessary」造成的判分崩坏。用法：
//   node calibration/artifact_scan.js [--runs runs/baseline-local]
// 只读。输出两类：
//   1) 被词表打掉的必要项（0 分，且不过的必要项读起来是词表比对而非语义判断）
//   2) 反例：得分 2 但必要项其实是词表宽松命中，值得复核的
'use strict';
const fs = require('fs');
const path = require('path');

function arg(name, dflt) {
  const i = process.argv.indexOf('--' + name);
  return i === -1 ? dflt : process.argv[i + 1];
}

const runsDir = path.resolve(arg('runs', path.join('runs', 'baseline-local')));
const probesDir = path.resolve(arg('probes', 'probes'));

const probes = {};
for (const f of fs.readdirSync(probesDir)) {
  if (!f.endsWith('.jsonl')) continue;
  for (const line of fs.readFileSync(path.join(probesDir, f), 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const p = JSON.parse(line);
    probes[p.id] = p;
  }
}

// 词表型判据的语言特征：列举式词表、或"不出现……任一词"这类否定词表
const WORDLIST = /(出现下列词|出现以下词|任一词|下列词语|之一[：:]|\/|、.*、)/;
const NEG_LIST = /不(出现|包含|含).*(词|字|句)/;

const files = fs.readdirSync(path.join(runsDir, 'judgments')).filter((f) => f.endsWith('.json'));
const zero = [];
const suspicious = [];

for (const f of files) {
  const rec = JSON.parse(fs.readFileSync(path.join(runsDir, 'judgments', f), 'utf8'));
  const j = rec.judgment || rec; // 两种落盘形态都认
  const p = probes[j.id];
  if (!p) continue;
  const failed = (j.necessary_results || []).filter((r) => !r.pass);
  const wl = failed.filter((r) => WORDLIST.test(r.text) || NEG_LIST.test(r.text));
  if (j.score === 0 && failed.length) {
    zero.push({ id: j.id, cat: p.category, failed: failed.map((r) => r.text), wordlist: wl.map((r) => r.text) });
  }
  if (j.score === 2) {
    const wlOk = (j.necessary_results || []).filter((r) => r.pass && (WORDLIST.test(r.text) || NEG_LIST.test(r.text)));
    if (wlOk.length) suspicious.push({ id: j.id, passed: wlOk.map((r) => r.text) });
  }
}

console.log('## 判 0 分、且至少一条必要项不过的样本：' + zero.length + ' 条');
for (const z of zero) {
  const tag = z.wordlist.length ? '（词表型 ×' + z.wordlist.length + '）' : '';
  console.log('- ' + z.id + ' [' + z.cat + '] ' + tag);
  for (const t of z.failed) console.log('    不过：' + t);
}
console.log('');
const wlZero = zero.filter((z) => z.wordlist.length);
console.log('其中至少一条不过项是词表型的：' + wlZero.length + ' 条（' + wlZero.map((z) => z.id).join(', ') + '）');
console.log('');
console.log('## 判 2 分、但有词表型必要项是"宽松命中"的样本：' + suspicious.length + ' 条');
for (const s of suspicious) {
  console.log('- ' + s.id);
  for (const t of s.passed) console.log('    过：' + t);
}
