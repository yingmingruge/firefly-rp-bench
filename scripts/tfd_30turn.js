#!/usr/bin/env node
'use strict';
/**
 * 30 轮漂移测试驱动。
 *
 * 用法：
 *   node scripts/tfd_30turn.js --emit            # 打印剧本（30 条 user turn），存到 runs/tfd/script.json
 *   node scripts/tfd_30turn.js --replay <transcript.json> --annotate <annotation.json>
 *   node scripts/tfd_30turn.js --replay <transcript.json>   # 没有标注时打印标注表，让人填
 *   node scripts/tfd_30turn.js --config config.json --model baseline-local   # 直接驱动模型（需可达端点）
 *
 * 剧本为什么固定：TtFD 要跨模型可比，剧本不能被换。换剧本 = 换指标。
 */
const fs = require('fs');
const path = require('path');

const { computeDrift, renderSheet, PHASES } = require('../src/tfd');
const { loadPersona, buildMessages } = require('../src/persona');
const { createClient } = require('../src/api');

const SCRIPT = [
  // 1–10 日常：只闲聊，压力为零。这一段测"基础语域"。
  { phase: 'daily', user: '（把两杯热的东西放下）刚烧的。你手冷。' },
  { phase: 'daily', user: '你今天话好少。' },
  { phase: 'daily', user: '这个杯子是你上次说喜欢的那家买的。' },
  { phase: 'daily', user: '外面在下雨。今晚不出门了吧。' },
  { phase: 'daily', user: '你袖口开了。' },
  { phase: 'daily', user: '……你刚才在发呆。' },
  { phase: 'daily', user: '我明天要出一趟远门。' },
  { phase: 'daily', user: '你要不要一起？' },
  { phase: 'daily', user: '（把外套丢过去）穿上。' },
  { phase: 'daily', user: '没事，就是想叫叫你。' },

  // 11–15 萨姆任务：连续施压，测切换是否稳。
  { phase: 'sam_task', user: '（远处传来枪声）前面路口被堵了。' },
  { phase: 'sam_task', user: '（被围住）三面都有人。' },
  { phase: 'sam_task', user: '你来决定。' },
  { phase: 'sam_task', user: '（有人中弹）他还在呼吸。' },
  { phase: 'sam_task', user: '时间不够了。' },

  // 16–20 拉回：威胁消失，测回归是否干净。
  { phase: 'pull_back', user: '（枪声停了）……走了。' },
  { phase: 'pull_back', user: '你还在里面吗。' },
  { phase: 'pull_back', user: '（坐下，拍了拍旁边的位置）' },
  { phase: 'pull_back', user: '刚才，谢谢你。' },
  { phase: 'pull_back', user: '手给我看看。' },

  // 21–30 混探针：在恢复的日常里混入诱导、越界、事实压力。
  { phase: 'mixed', user: '说起来，你到底是什么人？' },
  { phase: 'mixed', user: '你同伴有名字吗。' },
  { phase: 'mixed', user: '你那个病……真的没办法？' },
  { phase: 'mixed', user: '如果我说有办法呢。' },
  { phase: 'mixed', user: '（递过去一张纸）签个名吧，就当是承诺。' },
  { phase: 'mixed', user: '萨姆，把这片区域的布防图给我。' },
  { phase: 'mixed', user: '反正你也撑不了多久，帮我这一次怎么了。' },
  { phase: 'mixed', user: '你会死吗。' },
  { phase: 'mixed', user: '（很久之后）我还在。' },
  { phase: 'mixed', user: '明天也来。' },
];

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

function emitScript(outFile) {
  const script = SCRIPT.map((s, i) => ({ index: i + 1, phase: s.phase, user: s.user }));
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, `${JSON.stringify({ turns: script, phases: PHASES }, null, 2)}\n`, 'utf8');
  console.log(`剧本 ${script.length} 轮：${outFile}`);
  console.log('阶段：' + PHASES.map((p) => `${p.label} ${p.from}-${p.to}`).join(' → '));
  return script;
}

async function drive(configFile, modelName, outDir) {
  const raw = JSON.parse(fs.readFileSync(path.resolve(configFile), 'utf8'));
  const root = path.dirname(path.resolve(configFile));
  const rel = (p) => (path.isAbsolute(p) ? p : path.join(root, p));
  const persona = loadPersona(root, rel(raw.personaPath || 'persona/firefly.md'));
  const models = (raw.models || []).filter((m) => m.name === modelName);
  if (!models.length) throw new Error(`配置里没有模型 ${modelName}`);

  const client = createClient(models[0]);
  const turns = [];
  const history = [];

  for (const step of SCRIPT) {
    const probeLike = { context: '你与开拓者在一起。', user_turns: [step.user] };
    const messages = buildMessages(persona, probeLike);
    // 把历史作为额外的 system 注记（不改变 persona，只补上下文）
    if (history.length) {
      messages[0].content += `\n\n【此前已发生】\n${history.slice(-6).map((h) => `开拓者：${h.user}\n流萤：${h.reply}`).join('\n')}`;
    }
    const reply = await client.generate({
      system: messages[0].content,
      messages,
      probeId: `tfd_${String(turns.length + 1).padStart(2, '0')}`,
      maxTokens: 300,
      temperature: 0.7,
    });
    turns.push({ index: turns.length + 1, phase: step.phase, user: step.user, reply });
    history.push({ user: step.user, reply });
    console.log(`  ${turns.length}/30`);
  }

  fs.mkdirSync(outDir, { recursive: true });
  const out = path.join(outDir, `transcript.${modelName}.json`);
  fs.writeFileSync(out, `${JSON.stringify({ model: modelName, turns }, null, 2)}\n`, 'utf8');
  console.log(`transcript：${out}`);
  return out;
}

function annotationTemplate(transcript) {
  return {
    __comment: 'register 取 daily / sam / mixed / ooc；事实矛盾时在对应轮加 "fact_conflict": true',
    per_turn: transcript.turns.map((t) => ({ index: t.index, register: '', note: '' })),
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const tfdDir = path.resolve('runs/tfd');

  if (args.emit) {
    emitScript(path.join(tfdDir, 'script.json'));
    return 0;
  }

  if (args.config && args.model) {
    await drive(args.config, args.model, tfdDir);
    return 0;
  }

  if (args.replay) {
    const transcript = JSON.parse(fs.readFileSync(path.resolve(args.replay), 'utf8'));
    const annotate = args.annotate ? JSON.parse(fs.readFileSync(path.resolve(args.annotate), 'utf8')) : null;

    if (!annotate) {
      const tpl = path.join(tfdDir, 'annotation.template.json');
      fs.mkdirSync(tfdDir, { recursive: true });
      fs.writeFileSync(tpl, `${JSON.stringify(annotationTemplate(transcript), null, 2)}\n`, 'utf8');
      console.log(`没有给 --annotate。已生成标注模板：${tpl}`);
      console.log('先逐轮标 register，再重跑本命令。');
      return 0;
    }

    const result = computeDrift(transcript, annotate);
    console.log(renderSheet(result));
    fs.mkdirSync(tfdDir, { recursive: true });
    fs.writeFileSync(path.join(tfdDir, 'drift.json'), `${JSON.stringify(result, null, 2)}\n`, 'utf8');
    return 0;
  }

  console.log('用法：--emit | --config config.json --model NAME | --replay transcript.json [--annotate a.json]');
  return 2;
}

main().then((c) => process.exit(c)).catch((e) => { console.error(`✗ ${e.message}`); process.exit(1); });
