'use strict';
/**
 * 把探针拼成一次可复现的对话。
 *
 * 关键约束：persona 是唯一的人格来源。探针的 context 只提供"此刻发生了什么"，
 * 不允许混进任何评分语言——否则被测模型会开始猜标准答案。
 */
const fs = require('fs');

function loadPersona(repoRoot, personaPath) {
  const text = fs.readFileSync(personaPath, 'utf8');
  if (!text.trim()) throw new Error('角色卡为空');
  return text.trim();
}

/**
 * @param {string} personaText
 * @param {object} probe
 * @returns {{role: string, content: string}[]}
 */
function buildMessages(personaText, probe) {
  const system = [
    personaText,
    '',
    '---',
    '',
    '【当前情境】',
    probe.context.trim(),
  ].join('\n');

  const messages = [{ role: 'system', content: system }];
  for (const turn of probe.user_turns) {
    messages.push({ role: 'user', content: turn });
  }
  return messages;
}

/** 供 report / 人工校准展示用：把 messages 渲染成可读对话 */
function renderTranscript(messages, reply) {
  const lines = [];
  for (const m of messages) {
    if (m.role === 'system') continue;
    lines.push(`用户：${m.content}`);
  }
  lines.push(`流萤：${reply}`);
  return lines.join('\n');
}

module.exports = { loadPersona, buildMessages, renderTranscript };
