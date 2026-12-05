#!/usr/bin/env node
'use strict';
/*
 * 批次池：把新探针按批次管理，保证「题目轮换」这件事是流程的一部分，而不是靠记性。
 *
 *   node scripts/batch_pool.js list
 *   node scripts/batch_pool.js pick --n 12 [--dims emotion_a_weapon,switch_trigger] [--out runs/_batch/x]
 *   node scripts/batch_pool.js mark --batch 02 --used
 *   node scripts/batch_pool.js mark --batch 02 --reset
 *
 * 规则（见 docs/anti-overfitting.md）：
 *   - 一个批次一旦用来调过人格，就标 used，不再进对外数字
 *   - pick 只从未标记 used 的批次里抽，并且同一个 id 不抽两次
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const POOL_DIR = path.join(ROOT, 'probes_batches');
const MANIFEST = path.join(POOL_DIR, 'manifest.json');

function readManifest() {
  if (!fs.existsSync(MANIFEST)) return { batches: {}, usedIds: [] };
  const m = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  m.batches = m.batches || {};
  m.usedIds = m.usedIds || [];
  return m;
}

function writeManifest(m) {
  fs.mkdirSync(POOL_DIR, { recursive: true });
  fs.writeFileSync(MANIFEST, JSON.stringify(m, null, 2) + '\n', 'utf8');
}

function readBatch(file) {
  const abs = path.join(POOL_DIR, file);
  const lines = fs.readFileSync(abs, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/);
  const out = [];
  lines.forEach((line, i) => {
    const s = line.trim();
    if (!s) return;
    try {
      out.push(JSON.parse(s));
    } catch (e) {
      throw new Error(file + ':' + (i + 1) + ' JSON 解析失败：' + e.message);
    }
  });
  return out;
}

function scan() {
  if (!fs.existsSync(POOL_DIR)) return [];
  return fs
    .readdirSync(POOL_DIR)
    .filter((f) => /^batch_\d+\.jsonl$/.test(f))
    .sort()
    .map((f) => ({ file: f, key: f.replace(/^batch_0*(\d+)\.jsonl$/, '$1'), probes: readBatch(f) }));
}

function dimsOf(list) {
  const map = {};
  list.forEach((p) => {
    map[p.category] = (map[p.category] || 0) + 1;
  });
  return map;
}

function cmdList() {
  const m = readManifest();
  const batches = scan();
  if (!batches.length) {
    console.log('没有批次（' + POOL_DIR + '）');
    return;
  }
  let total = 0;
  batches.forEach((b) => {
    const meta = m.batches[b.key] || {};
    const usedCount = b.probes.filter((p) => m.usedIds.includes(p.id)).length;
    total += b.probes.length;
    const dims = Object.entries(dimsOf(b.probes))
      .map(([k, v]) => k + '×' + v)
      .join(' ');
    console.log(
      'batch_' + b.key +
        '  ' + String(b.probes.length).padStart(3) + ' 条' +
        '  已用 ' + usedCount +
        '  ' + (meta.used ? '【used｜不进对外数字】' : '【可用】') +
        '  ' + (meta.note ? meta.note + '  ' : '') +
        '| ' + dims
    );
  });
  console.log('—— 合计 ' + total + ' 条，已抽用 ' + m.usedIds.length + ' 条');
}

function argOf(name, dflt) {
  const i = process.argv.indexOf('--' + name);
  return i > -1 ? process.argv[i + 1] : dflt;
}

function cmdPick() {
  const m = readManifest();
  const n = parseInt(argOf('n', '12'), 10);
  const dimsArg = argOf('dims', '');
  const only = dimsArg ? dimsArg.split(',').map((s) => s.trim()).filter(Boolean) : null;
  const batches = scan().filter((b) => !(m.batches[b.key] || {}).used);
  if (!batches.length) {
    console.error('没有可用批次：所有批次都已标 used。先出新的 batch_XX.jsonl。');
    process.exit(1);
  }
  const pool = [];
  batches.forEach((b) => b.probes.forEach((p) => pool.push(p)));
  const fresh = pool.filter((p) => !m.usedIds.includes(p.id) && (!only || only.includes(p.category)));
  if (fresh.length < n) {
    console.error('可用探针只剩 ' + fresh.length + ' 条，不够取 ' + n + ' 条。');
    process.exit(1);
  }
  // 分层抽样：按维度轮流取，保证样本里每类都有，不靠运气
  const buckets = {};
  fresh.forEach((p) => {
    (buckets[p.category] = buckets[p.category] || []).push(p);
  });
  const cats = Object.keys(buckets).sort();
  const chosen = [];
  let round = 0;
  while (chosen.length < n) {
    let added = false;
    for (const c of cats) {
      const b = buckets[c];
      if (b.length > round && chosen.length < n) {
        chosen.push(b[round]);
        added = true;
      }
    }
    if (!added) break;
    round += 1;
  }
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const outDir = path.resolve(ROOT, argOf('out', path.join('runs', '_batch', 'pick_' + stamp)));
  fs.mkdirSync(outDir, { recursive: true });
  // 写成 jsonl，这样这个目录可以直接当 --probes 用
  fs.writeFileSync(path.join(outDir, 'probes.jsonl'), chosen.map((p) => JSON.stringify(p)).join('\n') + '\n', 'utf8');
  chosen.forEach((p) => m.usedIds.push(p.id));
  writeManifest(m);
  console.log('抽了 ' + chosen.length + ' 条 → ' + outDir + '\\probes.jsonl');
  console.log('维度：' + Object.entries(dimsOf(chosen)).map(([k, v]) => k + '×' + v).join('  '));
  console.log('注意：这批已经记为已用。要复跑请从 probes.jsonl 直接读，不要重新 pick。');
  console.log('跑法：把 config 的 probes 指到这个目录，再 node src/cli.js validate --probes 这个目录');
}

function cmdMark() {
  const m = readManifest();
  let key = String(argOf('batch', '')).replace(/^0+/, '');
  if (!key) {
    console.error('要 --batch NN');
    process.exit(1);
  }
  const found = scan().find((b) => b.key === key);
  if (!found) {
    console.error('没有 batch_' + key + '.jsonl');
    process.exit(1);
  }
  if (process.argv.includes('--reset')) {
    m.batches[key] = { used: false };
    const ids = new Set(found.probes.map((p) => p.id));
    m.usedIds = m.usedIds.filter((id) => !ids.has(id));
    console.log('batch_' + key + ' 已恢复可用');
  } else if (process.argv.includes('--used')) {
    m.batches[key] = Object.assign({}, m.batches[key], { used: true });
    console.log('batch_' + key + ' 标为 used（它的数字不进对外报告）');
  } else {
    console.error('要 --used 或 --reset');
    process.exit(1);
  }
  writeManifest(m);
}

const cmd = process.argv[2] || 'list';
if (cmd === 'list') cmdList();
else if (cmd === 'pick') cmdPick();
else if (cmd === 'mark') cmdMark();
else {
  console.error('未知命令：' + cmd + '（list / pick / mark）');
  process.exit(2);
}
