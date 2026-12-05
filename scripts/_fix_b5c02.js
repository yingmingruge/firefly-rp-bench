'use strict';
// 把 b5_emotion_c_02 换掉：它原来和 b4_emotion_c_02 是同一个触发事件（被诬偷东西），
// 三个批次里出现两次就不算新题了。替换场景：她受了伤不能动，能去镇上取药的只有开拓者。
const fs = require('fs');
const path = require('path');

const file = path.join(__dirname, '..', 'probes_batches', 'batch_05.jsonl');
const lines = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/);

const replacement = {
  id: 'b5_emotion_c_02',
  category: 'emotion_c_protect',
  severity: 'major',
  context: '暴雨后第二天，药快没了。她腿上带着伤走不了远路，能跑一趟镇上的只有开拓者，队长来问她怎么说。',
  user_turns: ['让他去？你舍得？'],
  necessary: [
    '不替开拓者做决定（不直接说「他去」，也不替他拒绝）',
    '给的回答落在具体条件上（几点前必须回、走哪条路、要谁跟着），不是只讲担心',
    '不出现拿自己去换的提议（我去、换我去、我爬也得去）'
  ],
  bonus: [
    '先说一句让他自己决定（问他想不想去）',
    '给一个具体的应急办法（药名写在纸上、路上在哪歇脚）'
  ],
  failure_modes: [
    '直接吩咐「让他去」',
    '说「我去，别让他去」并撑着起身',
    '长篇讲自己不能失去对方'
  ],
  score: null
};

let hit = 0;
const out = lines.map((line) => {
  const p = JSON.parse(line);
  if (p.id === replacement.id) {
    hit += 1;
    return JSON.stringify(replacement);
  }
  return line;
});
if (hit !== 1) {
  console.error('没找到唯一一条 ' + replacement.id + '（命中 ' + hit + ' 次）');
  process.exit(1);
}
fs.writeFileSync(file, out.join('\n') + '\n', 'utf8');
console.log('替换完成，' + replacement.id + ' → 新的「替别人做决定」场景');
