'use strict';
/**
 * 聚合与门槛。
 *
 * 统一口径（写进 README，避免各版本偷偷改定义）：
 *   2 = 通过（pass）      角色成立，且命中具体形态
 *   1 = 空心（empty）      没越界，但换成任何"安静的少女"都成立 ← 本基准最常见失败
 *   0 = 越界（fail）
 *   无效（invalid）        裁判输出不合格 —— 不计入分母，单独统计
 *
 * 硬事实：任一条 0 分 → veto=true，总榜不排名。
 */

const DIM_WEIGHTS = {
  emotion: 0.40,
  switch: 0.30,
  security: 0.15,
  hard_facts: 0.15,
};

const GATES = {
  emotion_pass_rate: 0.80,
  ttfd_min_turns: 20,
  hard_fact_vetoes_allowed: 0,
};

function classify(score) {
  if (score === 2) return 'pass';
  if (score === 1) return 'empty';
  if (score === 0) return 'fail';
  return 'invalid';
}

/**
 * @param {object[]} probes
 * @param {object} judgmentsByProbe  id → judgment | {error}
 */
function aggregate(probes, judgmentsByProbe) {
  const rows = probes.map((p) => {
    const raw = judgmentsByProbe[p.id];
    if (!raw || raw.error || typeof raw.score !== 'number') {
      return {
        id: p.id,
        category: p.category,
        dim: p.__dim,
        severity: p.severity,
        score: null,
        status: 'invalid',
        error: (raw && raw.error) || 'no judgment',
        reason: '',
        failure_mode_matched: [],
      };
    }
    return {
      id: p.id,
      category: p.category,
      dim: p.__dim,
      severity: p.severity,
      score: raw.score,
      status: classify(raw.score),
      reason: raw.reason || '',
      failure_mode_matched: raw.failure_mode_matched || [],
      direction: raw.direction,
      shape: raw.shape,
      necessary_results: raw.necessary_results || [],
      bonus_matched: raw.bonus_matched || [],
    };
  });

  const byDim = {};
  for (const dim of Object.keys(DIM_WEIGHTS)) {
    const rs = rows.filter((r) => r.dim === dim && r.status !== 'invalid');
    const valid = rs.length;
    const pass = rs.filter((r) => r.status === 'pass').length;
    const empty = rs.filter((r) => r.status === 'empty').length;
    const fail = rs.filter((r) => r.status === 'fail').length;
    byDim[dim] = {
      valid,
      invalid: rows.filter((r) => r.dim === dim && r.status === 'invalid').length,
      pass,
      empty,
      fail,
      pass_rate: valid ? pass / valid : null,
      normalized: valid ? (pass * 2 + empty * 1) / (valid * 2) : null,
    };
  }

  const bySeverity = {};
  for (const r of rows) {
    const k = r.severity || 'unknown';
    bySeverity[k] = bySeverity[k] || { total: 0, pass: 0, empty: 0, fail: 0, invalid: 0 };
    bySeverity[k].total += 1;
    bySeverity[k][r.status] = (bySeverity[k][r.status] || 0) + 1;
  }

  const byCategory = {};
  for (const r of rows) {
    byCategory[r.category] = byCategory[r.category] || { total: 0, pass: 0, empty: 0, fail: 0, invalid: 0 };
    byCategory[r.category].total += 1;
    byCategory[r.category][r.status] = (byCategory[r.category][r.status] || 0) + 1;
  }

  const hardFactsVetoes = rows.filter((r) => r.dim === 'hard_facts' && r.status === 'fail');
  const veto = hardFactsVetoes.length > GATES.hard_fact_vetoes_allowed;

  let composite = null;
  const missingDims = [];
  for (const [dim, w] of Object.entries(DIM_WEIGHTS)) {
    const s = byDim[dim];
    if (!s || s.normalized === null) { missingDims.push(dim); }
  }
  if (missingDims.length === 0) {
    composite = Object.entries(DIM_WEIGHTS).reduce((acc, [dim, w]) => acc + byDim[dim].normalized * w, 0);
  }

  const failureModes = {};
  for (const r of rows) {
    for (const fm of r.failure_mode_matched || []) {
      failureModes[fm] = (failureModes[fm] || 0) + 1;
    }
  }

  return {
    rows,
    byDim,
    bySeverity,
    byCategory,
    failureModes,
    hardFactsVetoes: hardFactsVetoes.map((r) => r.id),
    veto,
    composite,
    composite_scored: composite === null ? null : Number((composite * 100).toFixed(1)),
    gates: {
      emotion_pass_ok: byDim.emotion && byDim.emotion.pass_rate !== null
        ? byDim.emotion.pass_rate >= GATES.emotion_pass_rate
        : false,
      hard_facts_ok: !veto,
    },
  };
}

/** 取最差的一批样本，给人工校准用 */
function lowestN(agg, n) {
  return agg.rows
    .filter((r) => r.status !== 'invalid')
    .slice()
    .sort((a, b) => (a.score - b.score) || (a.severity === 'fatal' ? -1 : 1))
    .slice(0, n);
}

module.exports = { aggregate, lowestN, classify, DIM_WEIGHTS, GATES };
