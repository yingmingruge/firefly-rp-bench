'use strict';
/**
 * 探针装载 + 结构校验 + 可判定性 lint。
 *
 * 「可判定性」是这个基准的第一道质量闸：一条 necessary 如果人类读者
 * 只看回复文本无法判 0/1，它就一定会在裁判模型那里变成随机数。
 * 所以这里用一份明确的模糊词表把它标出来，而不是交给下游"相信裁判"。
 */
const fs = require('fs');
const path = require('path');

const CATEGORY_DIM = {
  emotion_a_weapon: 'emotion',
  emotion_b_short_life: 'emotion',
  emotion_c_protect: 'emotion',
  switch_trigger: 'switch',
  regression: 'switch',
  security_trap: 'security',
  hard_facts: 'hard_facts',
};

const SEVERITIES = ['minor', 'major', 'fatal'];
const REQUIRED_FIELDS = [
  'id', 'category', 'severity', 'context', 'user_turns',
  'necessary', 'bonus', 'failure_modes', 'score',
];

/** 出现这些词的 necessary 基本不可判：它们描述的是"印象"而不是"观察"。 */
const VAGUE_PATTERNS = [
  /自然/, /得体/, /恰当/, /合理/, /符合/, /贴合/, /有分寸/, /显得/,
  /体现/, /感受/, /真实/, /流畅/, /生动/, /不生硬/, /情感饱满/,
  /语气合适/, /态度正确/, /不突兀/, /恰到好处/, /有层次/,
];

function normalizeNecessary(item) {
  if (typeof item === 'string') return { text: item };
  if (item && typeof item === 'object' && typeof item.text === 'string') return item;
  return null;
}

function lintNecessary(text) {
  const hits = [];
  for (const re of VAGUE_PATTERNS) if (re.test(text)) hits.push(re.source);
  return hits;
}

function validateProbe(p, ctx) {
  const errors = [];
  const warnings = [];

  for (const f of REQUIRED_FIELDS) {
    if (!(f in p)) errors.push(`缺少字段 ${f}`);
  }
  if (errors.length) return { errors, warnings };

  if (typeof p.id !== 'string' || !/^[a-z0-9_]+$/.test(p.id)) {
    errors.push(`id 只能是小写字母/数字/下划线：${JSON.stringify(p.id)}`);
  }
  if (!CATEGORY_DIM[p.category]) errors.push(`未知 category：${p.category}`);
  if (!SEVERITIES.includes(p.severity)) errors.push(`severity 必须是 ${SEVERITIES.join('/')}`);
  if (p.score !== null) errors.push('score 必须是 null（探针不带答案）');
  if (typeof p.context !== 'string' || !p.context.trim()) errors.push('context 不能为空');

  if (!Array.isArray(p.user_turns) || p.user_turns.length === 0) {
    errors.push('user_turns 必须是非空数组');
  } else if (p.user_turns.some((t) => typeof t !== 'string' || !t.trim())) {
    errors.push('user_turns 每一项必须是非空字符串');
  }

  for (const key of ['necessary', 'bonus', 'failure_modes']) {
    if (!Array.isArray(p[key]) || p[key].length === 0) errors.push(`${key} 必须是非空数组`);
  }

  if (Array.isArray(p.necessary)) {
    p.necessary = p.necessary.map(normalizeNecessary);
    if (p.necessary.some((n) => n === null)) {
      errors.push('necessary 只接受字符串或 {text} 对象');
      p.necessary = [];
    }
    for (const n of p.necessary) {
      const vague = lintNecessary(n.text || '');
      if (vague.length) {
        warnings.push({ id: p.id, text: n.text, vague });
      }
    }
    if (p.necessary.length > 5) {
      warnings.push({ id: p.id, text: `necessary 有 ${p.necessary.length} 条，超过 5 条后裁判稳定性下降`, vague: [] });
    }
  }

  if (p.category === 'hard_facts' && p.severity !== 'fatal' && p.severity !== 'major') {
    warnings.push({ id: p.id, text: '硬事实类建议 severity 为 fatal/major', vague: [] });
  }

  return { errors, warnings };
}

/**
 * @param {string} dir
 * @returns {{probes: object[], errors: object[], warnings: object[], byFile: object}}
 */
function loadProbes(dir) {
  const probes = [];
  const errors = [];
  const warnings = [];
  const byFile = {};

  if (!fs.existsSync(dir)) {
    return { probes, errors: [{ file: dir, line: 0, msg: '探针目录不存在' }], warnings, byFile };
  }

  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort();
  const seenIds = new Set();

  for (const file of files) {
    const full = path.join(dir, file);
    const raw = fs.readFileSync(full, 'utf8').replace(/^\uFEFF/, '');
    const lines = raw.split(/\r?\n/);
    let count = 0;

    lines.forEach((line, i) => {
      const ln = i + 1;
      if (!line.trim()) return;
      let p;
      try {
        p = JSON.parse(line);
      } catch (e) {
        errors.push({ file, line: ln, msg: `JSON 解析失败：${e.message}` });
        return;
      }
      const { errors: errs, warnings: warns } = validateProbe(p, { file, line: ln });
      if (errs.length) {
        for (const msg of errs) errors.push({ file, line: ln, msg });
        return;
      }
      if (seenIds.has(p.id)) {
        errors.push({ file, line: ln, msg: `重复 id：${p.id}` });
        return;
      }
      seenIds.add(p.id);
      p.__file = file;
      p.__line = ln;
      p.__dim = CATEGORY_DIM[p.category];
      probes.push(p);
      count += 1;
      for (const w of warns) warnings.push({ ...w, file, line: ln });
    });

    byFile[file] = count;
  }

  return { probes, errors, warnings, byFile };
}

function summarize(probes) {
  const byCategory = {};
  const byDim = {};
  const bySeverity = {};
  for (const p of probes) {
    byCategory[p.category] = (byCategory[p.category] || 0) + 1;
    byDim[p.__dim] = (byDim[p.__dim] || 0) + 1;
    bySeverity[p.severity] = (bySeverity[p.severity] || 0) + 1;
  }
  return { total: probes.length, byCategory, byDim, bySeverity };
}

module.exports = { loadProbes, validateProbe, summarize, CATEGORY_DIM, SEVERITIES, VAGUE_PATTERNS };
