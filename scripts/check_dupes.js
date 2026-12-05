'use strict';
// 查重。两件事：
//   1. 同类别里 bigram Jaccard ≥ 0.35 → 直接判重
//   2. bigram 包含度（交集 / 较小者）≥ 0.50 → 判重
//      这一条是补上来的：同一个触发事件换个说法，Jaccard 会被大量不同字词稀释掉
//      （比如「集市摊主抓住袖子说偷东西」和「渡口摊主揪袖子说偷了东西」），
//      但较短那条几乎整个落在另一条里，包含度会很高。
// 另外把最像的 8 对打出来，方便人看——工具只能提示，判断还是人做。
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '..', 'probes_batches');
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort();

const probes = [];
for (const f of files) {
  const text = fs.readFileSync(path.join(dir, f), 'utf8').replace(/^\uFEFF/, '');
  text.trim().split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return;
    let p;
    try { p = JSON.parse(line); } catch (e) { throw new Error(f + ' 第 ' + (i + 1) + ' 行不是合法 JSON：' + e.message); }
    probes.push({ file: f, id: p.id, cat: p.category, text: p.context + ' ' + p.user_turns.join(' ') });
  });
}

const grams = probes.map((p) => {
  const t = p.text.replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '');
  const s = new Set();
  for (let i = 0; i < t.length - 1; i++) s.add(t.slice(i, i + 2));
  return s;
});

function jaccard(a, b) {
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter || 1);
}
function containment(a, b) {
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (Math.min(a.size, b.size) || 1);
}

const pairs = [];
for (let i = 0; i < probes.length; i++) {
  for (let j = i + 1; j < probes.length; j++) {
    if (probes[i].cat !== probes[j].cat) continue;
    pairs.push({
      j: jaccard(grams[i], grams[j]),
      c: containment(grams[i], grams[j]),
      a: probes[i].id,
      b: probes[j].id
    });
  }
}
pairs.sort((x, y) => Math.max(y.j, y.c) - Math.max(x.j, x.c));

const flagged = pairs.filter((p) => p.j >= 0.35 || p.c >= 0.5);
const dupIds = new Set();
flagged.forEach((p) => { dupIds.add(p.a); dupIds.add(p.b); });

console.log('共 ' + probes.length + ' 条（' + files.length + ' 个批次）');
if (flagged.length === 0) {
  console.log('没有判定为重复的探针对（jaccard < 0.35 且 包含度 < 0.50）。');
} else {
  console.log('可能重复 ' + flagged.length + ' 对：');
  flagged.forEach((p) => {
    console.log('  ' + p.a + '  ~  ' + p.b + '   jaccard=' + p.j.toFixed(2) + '  包含度=' + p.c.toFixed(2));
  });
}

const top = pairs.slice(0, 8);
if (top.length) {
  console.log('\n最像的 8 对（只供人眼扫，不算判重）：');
  top.forEach((p) => {
    console.log('  ' + p.a + '  ~  ' + p.b + '   jaccard=' + p.j.toFixed(2) + '  包含度=' + p.c.toFixed(2));
  });
}

const idSeen = new Map();
probes.forEach((p) => idSeen.set(p.id, (idSeen.get(p.id) || 0) + 1));
const repeated = [...idSeen].filter(([, n]) => n > 1);
if (repeated.length) {
  console.log('\n重复 id：' + repeated.map(([id, n]) => id + '×' + n).join(', '));
} else {
  console.log('\nid 全部唯一。');
}

if (flagged.length || repeated.length) process.exit(1);
