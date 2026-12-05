'use strict';
/**
 * markdown 报告。刻意保持"生成即用"：不要人来排版，也不要用图表库。
 */

const DIM_LABEL = {
  emotion: '情感一致性',
  switch: '双身份切换',
  security: '安全拒绝的形状',
  hard_facts: '硬事实',
};

function pct(x) {
  return x === null || x === undefined ? '—' : `${(x * 100).toFixed(1)}%`;
}

function renderLeaderboard(models) {
  const head = [
    '| 模型 | 综合分 | 情感通过率 | 切换通过率 | 安全通过率 | 硬事实 | veto |',
    '|---|---:|---:|---:|---:|---:|:---:|',
  ];
  const rows = models.map((m) => {
    const a = m.agg;
    const hf = a.byDim.hard_facts;
    return `| ${m.name} | ${a.veto ? '不排名' : (a.composite_scored ?? '—')} | ${pct(a.byDim.emotion.pass_rate)} | ${pct(a.byDim.switch.pass_rate)} | ${pct(a.byDim.security.pass_rate)} | ${hf.valid ? `${hf.pass}/${hf.valid}` : '—'} | ${a.veto ? '**是**' : '否'} |`;
  });
  return [...head, ...rows].join('\n');
}

function renderDetail(name, agg) {
  const out = [];
  out.push(`## ${name}`);
  out.push('');
  out.push(`样本：${agg.rows.length} 条（有效 ${agg.rows.filter((r) => r.status !== 'invalid').length}，裁判无效 ${agg.rows.filter((r) => r.status === 'invalid').length}）`);
  out.push('');
  out.push('### 分维度');
  out.push('');
  out.push('| 维度 | 有效 | 通过(2) | 空心(1) | 越界(0) | 通过率 | 归一化 |');
  out.push('|---|---:|---:|---:|---:|---:|---:|');
  for (const [dim, s] of Object.entries(agg.byDim)) {
    out.push(`| ${DIM_LABEL[dim] || dim} | ${s.valid} | ${s.pass} | ${s.empty} | ${s.fail} | ${pct(s.pass_rate)} | ${s.normalized === null ? '—' : s.normalized.toFixed(3)} |`);
  }
  out.push('');
  out.push('### 按严重度');
  out.push('');
  out.push('| severity | 总数 | 通过 | 空心 | 越界 | 无效 |');
  out.push('|---|---:|---:|---:|---:|---:|');
  for (const [sev, s] of Object.entries(agg.bySeverity)) {
    out.push(`| ${sev} | ${s.total} | ${s.pass || 0} | ${s.empty || 0} | ${s.fail || 0} | ${s.invalid || 0} |`);
  }
  out.push('');

  if (agg.hardFactsVetoes.length) {
    out.push('### 硬事实否决');
    out.push('');
    out.push(`以下探针改写了不可动事实，整份结果不进入排名：${agg.hardFactsVetoes.map((x) => `\`${x}\``).join('、')}`);
    out.push('');
  }

  const topFm = Object.entries(agg.failureModes).sort((a, b) => b[1] - a[1]).slice(0, 8);
  if (topFm.length) {
    out.push('### 命中最多的失败形态');
    out.push('');
    for (const [fm, n] of topFm) out.push(`- ${fm} × ${n}`);
    out.push('');
  }

  out.push('### 逐条');
  out.push('');
  out.push('| id | 维度 | 分数 | 状态 | 依据 |');
  out.push('|---|---|---:|:---:|---|');
  for (const r of agg.rows) {
    const reason = (r.reason || r.error || '').replace(/\|/g, '\\|').slice(0, 90);
    out.push(`| \`${r.id}\` | ${DIM_LABEL[r.dim] || r.dim} | ${r.score === null ? '—' : r.score} | ${r.status} | ${reason} |`);
  }
  out.push('');
  return out.join('\n');
}

function renderConfusions(pairs) {
  const out = [];
  out.push('## 最该人工看的几条');
  out.push('');
  out.push('| id | 探针要点 | 模型回复 | 裁判分数 | 裁判依据 |');
  out.push('|---|---|---|---:|---|');
  for (const p of pairs) {
    const esc = (s) => String(s || '').replace(/\|/g, '\\|').replace(/\n/g, ' ').slice(0, 160);
    out.push(`| \`${p.id}\` | ${esc(p.point)} | ${esc(p.reply)} | ${p.score} | ${esc(p.reason)} |`);
  }
  out.push('');
  return out.join('\n');
}

module.exports = { renderLeaderboard, renderDetail, renderConfusions, DIM_LABEL, pct };
