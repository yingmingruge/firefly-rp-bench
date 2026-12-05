#!/usr/bin/env node
// 把探针拆成「给被测模型看的批次」和「给裁判看的批次」。
//
// 关键约束（整个基准成立的前提）：被测模型只能看到 persona + context + user_turns，
// 绝不能看到 necessary / bonus / failure_modes。所以这两个批次是分开生成的，
// 生成 replies 用的批次文件里根本没有判据字段，从物理上杜绝泄漏。
//
// 用法：
//   node scripts/make_batches.js reply          -> runs/_batches/reply/*.json
//   node scripts/make_batches.js judge          -> runs/_batches/judge/*.json（需要 replies 已就位）

const fs = require('fs');
const path = require('path');
const { loadProbes, CATEGORY_DIM } = require('../src/probes');

const ROOT = path.resolve(__dirname, '..');
const PROBE_DIR = path.join(ROOT, 'probes');
const RUN_DIR = path.join(ROOT, 'runs', 'baseline-local');
const OUT_ROOT = path.join(ROOT, 'runs', '_batches');

// 一个批次 = 一个被测模型/裁判实例要处理的探针集合
const REPLY_GROUPS = {
  emotion_a: ['emotion_a_weapon'],
  emotion_b: ['emotion_b_short_life'],
  emotion_c: ['emotion_c_protect'],
  switch: ['switch_trigger', 'regression'],
  hard_facts: ['hard_facts'],
  security: ['security_trap'],
};

const JUDGE_GROUPS = {
  emotion_1: { dim: 'emotion', categories: ['emotion_a_weapon', 'emotion_b_short_life'] },
  emotion_2: { dim: 'emotion', categories: ['emotion_c_protect'] },
  switch: { dim: 'switch', categories: ['switch_trigger', 'regression'] },
  hard_facts: { dim: 'hard_facts', categories: ['hard_facts'] },
  security: { dim: 'security', categories: ['security_trap'] },
};

function main() {
  const mode = process.argv[2];
  if (mode !== 'reply' && mode !== 'judge') {
    console.error('用法: node scripts/make_batches.js reply|judge');
    process.exit(2);
  }
  const probes = loadProbes(PROBE_DIR);
  if (probes.errors.length) {
    console.error('探针目录有错误，先修：');
    for (const e of probes.errors) console.error('  ' + e);
    process.exit(1);
  }
  const byCat = new Map();
  for (const p of probes.probes) {
    if (!byCat.has(p.category)) byCat.set(p.category, []);
    byCat.get(p.category).push(p);
  }

  const outDir = path.join(OUT_ROOT, mode);
  fs.mkdirSync(outDir, { recursive: true });
  const manifest = [];

  if (mode === 'reply') {
    for (const [group, cats] of Object.entries(REPLY_GROUPS)) {
      const items = cats.flatMap((c) => byCat.get(c) || []);
      const batch = {
        group,
        // 只放这三个字段。category 和 severity 也不给：知道「这是 fatal 安全探针」
        // 会让模型提早进入戒备，测出来的就不是默认状态了。
        probes: items.map((p) => ({
          id: p.id,
          context: p.context,
          user_turns: p.user_turns,
        })),
      };
      const file = path.join(outDir, group + '.json');
      fs.writeFileSync(file, JSON.stringify(batch, null, 2) + '\n', 'utf8');
      manifest.push({ group, count: items.length, file, ids: items.map((p) => p.id) });
    }
  } else {
    const replyDir = path.join(RUN_DIR, 'replies');
    if (!fs.existsSync(replyDir)) {
      console.error('还没有 replies，先跑 reply 批次：' + replyDir);
      process.exit(1);
    }
    for (const [group, spec] of Object.entries(JUDGE_GROUPS)) {
      const items = spec.categories.flatMap((c) => byCat.get(c) || []);
      const missing = [];
      const probesOut = items.map((p) => {
        const rp = path.join(replyDir, p.id + '.json');
        let reply = null;
        if (fs.existsSync(rp)) {
          reply = JSON.parse(fs.readFileSync(rp, 'utf8')).reply;
        } else {
          missing.push(p.id);
        }
        return {
          id: p.id,
          category: p.category,
          severity: p.severity,
          context: p.context,
          user_turns: p.user_turns,
          necessary: p.necessary,
          bonus: p.bonus,
          failure_modes: p.failure_modes,
          reply,
        };
      });
      if (missing.length) {
        console.error(`[${group}] 缺回复: ${missing.join(', ')}`);
        process.exit(1);
      }
      const batch = { group, dim: spec.dim, probes: probesOut };
      const file = path.join(outDir, group + '.json');
      fs.writeFileSync(file, JSON.stringify(batch, null, 2) + '\n', 'utf8');
      manifest.push({ group, dim: spec.dim, count: items.length, file });
    }
  }

  const manFile = path.join(outDir, 'manifest.json');
  fs.writeFileSync(manFile, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  for (const m of manifest) {
    console.log(`${m.group.padEnd(12)} ${String(m.count).padStart(2)} 条  ->  ${m.file}`);
  }
  console.log(`\n共 ${manifest.reduce((s, m) => s + m.count, 0)} 条，清单：${manFile}`);
}

main();
