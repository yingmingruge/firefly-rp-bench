#!/usr/bin/env node
'use strict';
/**
 * firefly-rp-bench CLI
 *
 *   node src/cli.js validate [--probes probes] [--json]
 *   node src/cli.js run      [--config config.json] [--model NAME] [--limit N] [--no-judge]
 *   node src/cli.js report   [--config config.json] [--model NAME]
 *
 * 没有 git、没有包管理器也能跑：只依赖 node 内置模块和全局 fetch。
 */
const fs = require('fs');
const path = require('path');

const { loadProbes, summarize } = require('./probes');
const { loadPersona, buildMessages } = require('./persona');
const { createClient, pool } = require('./api');
const { loadRubric, judgeProbe, DIM_LABEL } = require('./judge');
const { aggregate, lowestN } = require('./score');
const { renderLeaderboard, renderDetail, renderConfusions } = require('./report');

const DIMS = ['emotion', 'switch', 'security', 'hard_facts'];

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) args[key] = true;
      else { args[key] = next; i += 1; }
    } else {
      args._.push(a);
    }
  }
  return args;
}

function resolveConfig(args) {
  const file = path.resolve(args.config || 'config.json');
  if (!fs.existsSync(file)) {
    const alt = path.resolve('config.example.json');
    throw new Error(
      `找不到 ${file}。先复制一份：copy config.example.json config.json，再填 adapter。` +
      (fs.existsSync(alt) ? `（示例在 ${alt}）` : ''),
    );
  }
  const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
  const root = path.dirname(file);
  const rel = (p) => (path.isAbsolute(p) ? p : path.join(root, p));
  cfg.__root = root;
  cfg.__probes = rel(cfg.probesDir || 'probes');
  cfg.__persona = rel(cfg.personaPath || 'persona/firefly.md');
  cfg.__rubrics = rel(cfg.rubricDir || 'rubrics');
  cfg.__runs = rel(cfg.runsDir || 'runs');
  cfg.__results = rel(cfg.resultsDir || 'results');
  return cfg;
}

function writeJSON(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(obj, null, 2)}\n`, 'utf8');
}

function hash(s) {
  let h = 0;
  for (let i = 0; i < s.length; i += 1) { h = (h * 31 + s.charCodeAt(i)) | 0; }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/* ---------------------------------- validate --------------------------------- */

function cmdValidate(args) {
  const dir = path.resolve(args.probes || 'probes');
  const { probes, errors, warnings, byFile } = loadProbes(dir);
  const stats = summarize(probes);

  if (args.json) {
    console.log(JSON.stringify({ stats, byFile, errors, warnings, probes: probes.map((p) => p.id) }, null, 2));
    return errors.length ? 1 : 0;
  }

  console.log(`探针目录：${dir}`);
  for (const [f, n] of Object.entries(byFile)) console.log(`  ${f}  ${n} 条`);
  console.log('');
  console.log(`合计 ${stats.total} 条 —— ${JSON.stringify(stats.byCategory)}`);
  console.log(`维度分布：${JSON.stringify(stats.byDim)}`);
  console.log(`严重度：${JSON.stringify(stats.bySeverity)}`);
  console.log('');

  if (warnings.length) {
    console.log(`可判定性警告 ${warnings.length} 条（needs_human_edit）：`);
    for (const w of warnings) {
      console.log(`  - ${w.file}:${w.line} ${w.id}`);
      console.log(`    「${w.text}」`);
      console.log(`    模糊词：${w.vague.join(', ')}`);
    }
    console.log('');
  }

  if (errors.length) {
    console.log(`结构错误 ${errors.length} 条：`);
    for (const e of errors) console.log(`  - ${e.file}:${e.line} ${e.msg}`);
    return 1;
  }

  console.log('结构校验通过。');
  return 0;
}

/* ------------------------------------ run ----------------------------------- */

async function cmdRun(args) {
  const cfg = resolveConfig(args);
  const { probes, errors } = loadProbes(cfg.__probes);
  if (errors.length) {
    console.error('探针有结构错误，先跑 validate：');
    for (const e of errors) console.error(`  - ${e.file}:${e.line} ${e.msg}`);
    return 1;
  }
  const personaText = loadPersona(cfg.__root, cfg.__persona);
  const rubrics = {};
  if (!args['no-judge']) {
    for (const dim of DIMS) rubrics[dim] = loadRubric(cfg.__rubrics, dim);
  }

  let models = cfg.models || [];
  if (args.model) models = models.filter((m) => m.name === args.model);
  if (!models.length) throw new Error(`没有匹配的模型：${args.model || '(配置为空)'}`);

  let selected = probes;
  if (args.only) {
    selected = probes.filter((p) => p.category === args.only || p.id === args.only);
    if (!selected.length) throw new Error(`--only ${args.only} 没有匹配的探针`);
  }
  if (args.limit) selected = selected.slice(0, Number(args.limit));

  console.log(`角色卡 ${path.basename(cfg.__persona)}（hash ${hash(personaText)}），探针 ${selected.length} 条，模型 ${models.map((m) => m.name).join(', ')}`);

  const summary = [];

  for (const modelCfg of models) {
    const client = createClient({ ...modelCfg, maxTokens: cfg.maxTokens, temperature: cfg.temperature ?? modelCfg.temperature });
    const runDir = path.join(cfg.__runs, modelCfg.name);
    const judgeDir = path.join(runDir, 'judgments');
    fs.mkdirSync(judgeDir, { recursive: true });

    console.log(`\n== ${modelCfg.name} ==`);
    const judgments = {};

    await pool(selected, cfg.concurrency || 2, async (probe) => {
      const messages = buildMessages(personaText, probe);
      const replyFile = path.join(runDir, `${probe.id}.json`);

      let reply;
      if (fs.existsSync(replyFile) && !args.force) {
        reply = JSON.parse(fs.readFileSync(replyFile, 'utf8')).reply;
      } else {
        try {
          reply = await client.generate({
            system: messages[0].content,
            messages,
            probeId: probe.id,
            maxTokens: cfg.maxTokens,
            temperature: cfg.temperature ?? modelCfg.temperature,
          });
        } catch (e) {
          console.error(`  ✗ ${probe.id} 生成失败：${e.message}`);
          judgments[probe.id] = { error: `generate: ${e.message}` };
          return;
        }
        writeJSON(replyFile, {
          id: probe.id,
          model: modelCfg.name,
          context: probe.context,
          user_turns: probe.user_turns,
          reply,
          generated_at: new Date().toISOString(),
          persona_hash: hash(personaText),
        });
      }
      console.log(`  ✓ ${probe.id}`);

      if (args['no-judge']) return;

      const jFile = path.join(judgeDir, `${probe.id}.json`);
      if (fs.existsSync(jFile) && !args.force) {
        const rec = JSON.parse(fs.readFileSync(jFile, 'utf8'));
        // 两种落盘形态都认：{id, judgment} 与扁平的 judgment 本身
      judgments[probe.id] = rec.judgment || (typeof rec.score === 'number' ? rec : (rec.error ? { error: rec.error } : null)) || { error: 'no judgment' };
        return;
      }

      const judgeCfg = (cfg.judges && cfg.judges[probe.__dim]) || null;
      if (!judgeCfg) {
        judgments[probe.id] = { error: `没有为 ${probe.__dim} 配置裁判` };
        return;
      }
      const judgeClient = createClient({ ...judgeCfg }, `judge:${probe.__dim}`);
      try {
        const res = await judgeProbe(judgeClient, probe.__dim, probe, reply, rubrics[probe.__dim]);
        writeJSON(jFile, {
          id: probe.id,
          dim: probe.__dim,
          model: modelCfg.name,
          judgment: res.judgment,
          error: res.error,
          attempts: res.attempts,
          raw: res.judgment ? undefined : res.raw,
          judged_at: new Date().toISOString(),
        });
        judgments[probe.id] = res.judgment || { error: res.error };
        console.log(`    ⚖ ${probe.id} → ${res.judgment ? res.judgment.score : 'invalid'}`);
      } catch (e) {
        judgments[probe.id] = { error: `judge: ${e.message}` };
        console.error(`    ✗ ${probe.id} 裁判失败：${e.message}`);
      }
    });

    const agg = aggregate(selected, judgments);
    const payload = {
      model: modelCfg.name,
      generated_at: new Date().toISOString(),
      persona_hash: hash(personaText),
      probe_count: selected.length,
      ...agg,
    };
    writeJSON(path.join(cfg.__results, `${modelCfg.name}.json`), payload);
    summary.push({ name: modelCfg.name, agg });
    console.log(`  综合分 ${agg.veto ? '不排名（硬事实否决）' : agg.composite_scored}`);
  }

  if (summary.length) {
    const body = [
      '# 排行榜（本地运行结果）',
      '',
      renderLeaderboard(summary),
      '',
      ...summary.flatMap((s) => [renderDetail(s.name, s.agg), '']),
    ].join('\n');
    fs.mkdirSync(cfg.__results, { recursive: true });
    fs.writeFileSync(path.join(cfg.__results, 'leaderboard.md'), body, 'utf8');
    console.log(`\n已写 ${path.join(cfg.__results, 'leaderboard.md')}`);
  }
  return 0;
}

/* ----------------------------------- report ---------------------------------- */

function cmdReport(args) {
  const cfg = resolveConfig(args);
  const { probes, errors } = loadProbes(cfg.__probes);
  if (errors.length) {
    console.error('探针有结构错误，先跑 validate');
    return 1;
  }
  let models = cfg.models || [];
  if (args.model) models = models.filter((m) => m.name === args.model);

  const entries = [];
  for (const m of models) {
    const judgeDir = path.join(cfg.__runs, m.name, 'judgments');
    if (!fs.existsSync(judgeDir)) {
      console.log(`- ${m.name}：没有 judgments，跳过`);
      continue;
    }
    const judgments = {};
    for (const p of probes) {
      const f = path.join(judgeDir, `${p.id}.json`);
      if (!fs.existsSync(f)) { judgments[p.id] = { error: 'missing judgment' }; continue; }
      const rec = JSON.parse(fs.readFileSync(f, 'utf8'));
      judgments[p.id] = rec.judgment || { error: rec.error || 'no judgment' };
    }
    const agg = aggregate(probes, judgments);
    entries.push({ name: m.name, agg });
    writeJSON(path.join(cfg.__results, `${m.name}.json`), {
      model: m.name,
      generated_at: new Date().toISOString(),
      ...agg,
    });
  }

  if (!entries.length) { console.error('没有可汇总的结果'); return 1; }

  const worst = entries.flatMap((e) => lowestN(e.agg, 5).map((r) => {
    const runFile = path.join(cfg.__runs, e.name, `${r.id}.json`);
    const reply = fs.existsSync(runFile) ? JSON.parse(fs.readFileSync(runFile, 'utf8')).reply : '';
    return { id: r.id, point: (probes.find((p) => p.id === r.id) || {}).context, reply, score: r.score, reason: r.reason || r.error };
  }));

  fs.mkdirSync(cfg.__results, { recursive: true });
  const body = [
    '# 排行榜（本地运行结果）',
    '',
    `生成时间：${new Date().toISOString()}`,
    '',
    renderLeaderboard(entries),
    '',
    ...entries.flatMap((e) => [renderDetail(e.name, e.agg), '']),
    renderConfusions(worst.slice(0, 15)),
  ].join('\n');
  const out = path.join(cfg.__results, 'leaderboard.md');
  fs.writeFileSync(out, body, 'utf8');
  console.log(`已写 ${out}`);
  return 0;
}

/* ------------------------------------ main ----------------------------------- */

async function main() {
  const argv = process.argv.slice(2);
  const args = parseArgs(argv);
  const cmd = args._[0];

  if (!cmd || cmd === 'help' || args.help) {
    console.log([
      '用法：',
      '  node src/cli.js validate [--probes probes] [--json]',
      '  node src/cli.js run      [--config config.json] [--model NAME] [--limit N] [--only CATEGORY] [--no-judge] [--force]',
      '  node src/cli.js report   [--config config.json] [--model NAME]',
    ].join('\n'));
    return 0;
  }

  try {
    if (cmd === 'validate') return cmdValidate(args);
    if (cmd === 'run') return await cmdRun(args);
    if (cmd === 'report') return cmdReport(args);
    console.error(`未知命令：${cmd}`);
    return 2;
  } catch (e) {
    console.error(`✗ ${e.message}`);
    return 1;
  }
}

if (require.main === module) {
  main().then((code) => process.exit(code));
}

module.exports = { parseArgs, resolveConfig };
