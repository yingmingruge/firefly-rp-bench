#!/usr/bin/env node
// 把一个批次文件（数组）拆成逐条文件，写进 harness 认的目录结构。
//
// 为什么要有这层：基线回复和裁判结果可以由外部（另一个进程/另一批 subagent）产出，
// 只要落到 runs/<model>/replies/<id>.json 和 runs/<model>/judgments/<id>.json，
// 后面的 report 就能像普通跑完一样重算。这个脚本就是那道「入库校验」的门——
// 不合规的条目直接退回，绝不静默写进去。
//
// 用法：
//   node scripts/import_batch.js replies   runs/baseline-local/batch_emotion_a.json
//   node scripts/import_batch.js judgments runs/baseline-local/batch_judge_emotion_1.json

const fs = require('fs');
const path = require('path');
const { loadProbes } = require('../src/probes');
const { validateJudgment } = require('../src/judge');

const ROOT = path.resolve(__dirname, '..');
const RUN_DIR = path.join(ROOT, 'runs', 'baseline-local');
const MODEL_LABEL = 'baseline-local(simulated deepseek-flash, isolated calls)';

function fail(msg) {
  console.error('入库失败：' + msg);
  process.exit(1);
}

function main() {
  const kind = process.argv[2];
  const file = process.argv[3];
  if (!['replies', 'judgments'].includes(kind) || !file) {
    console.error('用法: node scripts/import_batch.js replies|judgments <batch.json>');
    process.exit(2);
  }
  if (!fs.existsSync(file)) fail('文件不存在：' + file);

  const probes = loadProbes(path.join(ROOT, 'probes'));
  const byId = new Map(probes.probes.map((p) => [p.id, p]));

  let items;
  try {
    items = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    fail('不是合法 JSON：' + e.message);
  }
  if (!Array.isArray(items)) fail('顶层必须是数组');

  const target = path.join(RUN_DIR, kind);
  fs.mkdirSync(target, { recursive: true });

  const errors = [];
  const written = [];
  for (const [i, it] of items.entries()) {
    const where = `第 ${i + 1} 条` + (it && it.id ? `（${it.id}）` : '');
    if (!it || typeof it !== 'object') { errors.push(where + ' 不是对象'); continue; }
    const probe = byId.get(it.id);
    if (!probe) { errors.push(where + ' 的 id 不在探针库里'); continue; }

    if (kind === 'replies') {
      let reply = typeof it.reply === 'string' ? it.reply.trim() : '';
      // 有些模型会自己加「流萤：」前缀，去掉，只留台词本身
      reply = reply.replace(/^\s*(流萤|Firefly|萨姆|SAM)\s*[：:]\s*/i, '');
      if (!reply) { errors.push(where + ' reply 为空'); continue; }
      if (reply.length > 2000) { errors.push(where + ` reply 过长（${reply.length} 字）`); continue; }
      const out = {
        id: it.id,
        model: MODEL_LABEL,
        reply,
        generated_at: new Date().toISOString(),
      };
      fs.writeFileSync(path.join(target, it.id + '.json'), JSON.stringify(out, null, 2) + '\n', 'utf8');
      written.push(it.id);
    } else {
      const { errors: verr } = validateJudgment(it, probe);
      if (verr.length) { errors.push(where + ' 校验不过：' + verr.join('；')); continue; }
      // 落盘形态与 run 命令一致：{ id, judgment }。run 记录里判分就嵌在 judgment 下，
      // 两边写成同一形状，report 才读得到。
      fs.writeFileSync(path.join(target, it.id + '.json'), JSON.stringify({ id: it.id, judgment: it }, null, 2) + '\n', 'utf8');
      written.push(it.id);
    }
  }

  console.log(`[${kind}] 收到 ${items.length} 条，写入 ${written.length} 条 -> ${target}`);
  if (errors.length) {
    console.error(`有 ${errors.length} 条被退回：`);
    for (const e of errors) console.error('  - ' + e);
    process.exit(1);
  }
}

main();
