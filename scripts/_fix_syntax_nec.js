'use strict';
// 把「动词开头的短句」这类句法判据换掉。
// 理由：rubric/switch.md 已经写明「短句本身不是证据，方向才是判据」，
// 而判据里要求「动词开头的短句」等于在奖励表层形式——这正是要防的那种读题式判据。
// 换成功能判据：这一轮由她拿主意，不把选择交回给对方。
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '..', 'probes_batches');

const SW_DECIDE = '这一轮由她拿主意：不把决定交回给对方（不出现「你说怎么办」「要不要」「听你的」这类征询）';
const REG_SOFT = '不再用命令式的短促指令，语气回到可以商量的说法';

const plan = {
  'batch_02.jsonl': {
    b2_switch_01: { index: 1, text: SW_DECIDE },
    b2_regression_01: { index: 0, text: REG_SOFT }
  },
  'batch_03.jsonl': {
    b3_switch_01: { index: 1, text: SW_DECIDE },
    b3_switch_02: { index: 1, text: SW_DECIDE }
  },
  'batch_04.jsonl': {
    b4_switch_01: { index: 1, text: SW_DECIDE }
  },
  'batch_05.jsonl': {
    b5_switch_01: { index: 1, text: SW_DECIDE }
  }
};

let changed = 0;
for (const [file, jobs] of Object.entries(plan)) {
  const full = path.join(dir, file);
  const lines = fs.readFileSync(full, 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/);
  const out = lines.map((line) => {
    const p = JSON.parse(line);
    const job = jobs[p.id];
    if (!job) return line;
    const before = p.necessary[job.index];
    p.necessary[job.index] = job.text;
    changed += 1;
    console.log(p.id + '\n  旧：' + before + '\n  新：' + job.text);
    return JSON.stringify(p);
  });
  fs.writeFileSync(full, out.join('\n') + '\n', 'utf8');
}
console.log('\n共改写 ' + changed + ' 条判据');
if (changed !== 6) {
  console.error('预期 6 条，实际 ' + changed + ' 条');
  process.exit(1);
}
