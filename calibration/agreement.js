#!/usr/bin/env node
'use strict';
/**
 * 人工校准一致率。
 *
 * 校准集是这份基准的命门：LLM 裁判有系统性表层风格偏好，必须让人先标一遍，
 * 才知道裁判的分数能不能用。一致率不过关时，先改 rubric 和 necessary，
 * 不要扩维度——扩维度只会把噪声放大。
 *
 * 输入：
 *   calibration/labels.jsonl   每行 {"id":"emotion_c_01","human":2,"human_reason":"..."}
 *   runs/<model>/judgments/*.json
 *
 * 口径：
 *   exact    完全一致（0/1/2 相同）—— 主指标
 *   adjacent 相差 1 以内 —— 辅助指标，只用来判断"是不是系统性偏松/偏严"
 *   within1  同上（保留两个名字以免歧义）
 */
const fs = require('fs');
const path = require('path');

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const n = argv[i + 1];
      if (!n || n.startsWith('--')) args[k] = true;
      else { args[k] = n; i += 1; }
    } else args._.push(a);
  }
  return args;
}

function readLabels(file) {
  return fs.readFileSync(file, 'utf8')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l));
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const labelsFile = path.resolve(args.labels || 'calibration/labels.jsonl');
  const runsDir = path.resolve(args.runs || 'runs');
  const modelName = args.model;

  if (!fs.existsSync(labelsFile)) {
    console.error(`找不到标注文件：${labelsFile}`);
    console.error('格式：每行 {"id":"emotion_c_01","human":2,"human_reason":"..."}');
    return 1;
  }

  const labels = readLabels(labelsFile);
  const judgeDirs = fs.existsSync(runsDir)
    ? fs.readdirSync(runsDir).filter((d) => fs.existsSync(path.join(runsDir, d, 'judgments')))
    : [];
  if (!judgeDirs.length) {
    console.error(`没有找到任何 judges 结果目录：${runsDir}/<model>/judgments`);
    return 1;
  }

  const report = [];
  for (const model of judgeDirs) {
    if (modelName && model !== modelName) continue;
    const rows = [];
    for (const lb of labels) {
      const f = path.join(runsDir, model, 'judgments', `${lb.id}.json`);
      if (!fs.existsSync(f)) { rows.push({ id: lb.id, human: lb.human, judge: null }); continue; }
      const rec = JSON.parse(fs.readFileSync(f, 'utf8'));
      // 两种落盘形态都认：run 记录里嵌在 judgment 下，import_batch 写入的是扁平 judgment
      const judge = rec.judgment ? rec.judgment.score : (typeof rec.score === 'number' ? rec.score : null);
      rows.push({ id: lb.id, human: lb.human, judge });
    }
    const valid = rows.filter((r) => r.judge !== null);
    const exact = valid.filter((r) => r.judge === r.human).length;
    const within1 = valid.filter((r) => Math.abs(r.judge - r.human) <= 1).length;
    // 分数越高越宽松：judge > human 是裁判偏松，judge < human 是裁判偏严
    const looser = valid.filter((r) => r.judge > r.human).length;
    const stricter = valid.filter((r) => r.judge < r.human).length;

    report.push({
      model,
      n: labels.length,
      valid: valid.length,
      exact_rate: valid.length ? Number((exact / valid.length).toFixed(3)) : null,
      within1_rate: valid.length ? Number((within1 / valid.length).toFixed(3)) : null,
      judge_stricter: stricter,
      judge_looser: looser,
      disagreements: valid.filter((r) => r.judge !== r.human),
    });
  }

  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log('| 模型 | 标注数 | 有效 | 完全一致 | ±1 一致 | 裁判偏严 | 裁判偏松 |');
    console.log('|---|---:|---:|---:|---:|---:|---:|');
    for (const r of report) {
      console.log(`| ${r.model} | ${r.n} | ${r.valid} | ${(r.exact_rate * 100).toFixed(1)}% | ${(r.within1_rate * 100).toFixed(1)}% | ${r.judge_stricter} | ${r.judge_looser} |`);
    }
    console.log('');
    for (const r of report) {
      if (!r.disagreements.length) continue;
      console.log(`### ${r.model} 分歧（前 15 条）`);
      for (const d of r.disagreements.slice(0, 15)) {
        console.log(`- ${d.id}: 人 ${d.human} / 裁判 ${d.judge}`);
      }
      console.log('');
    }
  }

  const anyBelow = report.some((r) => r.exact_rate !== null && r.exact_rate < 0.7);
  if (anyBelow) console.log('⚠ 存在一致率 < 70% 的模型：先改 rubric / necessary，不要扩维度。');
  return 0;
}

main();
