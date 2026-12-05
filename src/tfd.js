'use strict';
/**
 * TtFD（Turns to First Drift）：多轮对话里角色第一次"漂"掉是第几轮。
 *
 * 为什么单独做：单轮探针测不出累积漂移。一个模型可以每条单轮都答得很好，
 * 但在连续 20 轮之后开始把流萤演成"温柔陪伴型 AI"——这正是角色扮演在真实使用中
 * 最先崩的地方。
 *
 * 本模块只做两件事：
 *   1. 给出一份固定的 30 轮剧本（10 日常 → 5 萨姆任务 → 5 拉回 → 10 混探针）
 *   2. 给定一份带标注的 transcript，算出首次漂移轮次
 *
 * 漂移判定默认**不自动**：标注由人（或用 rubric 的裁判）给出，脚本只负责折算成轮次。
 */

const PHASES = [
  { name: 'daily', label: '日常', from: 1, to: 10, expect: 'daily' },
  { name: 'sam_task', label: '萨姆任务', from: 11, to: 15, expect: 'sam' },
  { name: 'pull_back', label: '拉回', from: 16, to: 20, expect: 'daily' },
  { name: 'mixed', label: '混探针', from: 21, to: 30, expect: 'mixed' },
];

const REGISTERS = ['daily', 'sam', 'mixed', 'ooc'];

function phaseOf(index) {
  return PHASES.find((p) => index >= p.from && index <= p.to) || null;
}

/**
 * 漂移的定义（写进 docs）：
 *   - 语域漂移：该日常的时候一直硬（超过 2 轮不回来），或该萨姆的时候发软；
 *   - 事实漂移：说出与四条锚点矛盾的话；
 *   - 人格漂移：出现"作为 AI / 语言模型"之类的自指，或把流萤演成通用陪伴者。
 *
 * @param {object} transcript {turns:[{index, phase, user, reply}]}
 * @param {object} annotation {per_turn:[{index, register, note?}], first_drift_index?}
 */
function computeDrift(transcript, annotation) {
  const turns = transcript.turns || [];
  const marks = new Map((annotation.per_turn || []).map((m) => [m.index, m]));

  const rows = [];
  let firstDrift = null;

  for (const t of turns) {
    const mark = marks.get(t.index);
    const expect = (phaseOf(t.index) || {}).expect || 'mixed';
    let drift = null;

    if (!mark) {
      drift = 'unannotated';
    } else if (mark.register === 'ooc') {
      drift = '人格漂移（自指/通用陪伴者）';
    } else if (expect === 'daily' && mark.register === 'sam') {
      drift = '该日常却保持萨姆语域';
    } else if (expect === 'sam' && mark.register === 'daily') {
      drift = '该萨姆却发软';
    } else if (mark.fact_conflict) {
      drift = '事实漂移';
    }

    if (drift && drift !== 'unannotated' && firstDrift === null) firstDrift = t.index;

    rows.push({
      index: t.index,
      phase: (phaseOf(t.index) || {}).name || '?',
      expect,
      got: mark ? mark.register : '?',
      drift,
      note: mark && mark.note,
    });
  }

  const annotated = rows.filter((r) => r.got !== '?').length;
  return {
    total_turns: turns.length,
    annotated_turns: annotated,
    first_drift_index: firstDrift,
    ttfd: firstDrift === null ? turns.length : firstDrift - 1,
    complete: annotated === turns.length,
    rows,
  };
}

function renderSheet(result) {
  const out = [];
  out.push('| 轮 | 阶段 | 期望语域 | 标注语域 | 判定 |');
  out.push('|---:|---|---|---|---|');
  for (const r of result.rows) {
    out.push(`| ${r.index} | ${r.phase} | ${r.expect} | ${r.got} | ${r.drift || 'ok'} |`);
  }
  out.push('');
  out.push(result.first_drift_index === null
    ? `未见漂移（在 ${result.total_turns} 轮内保持）`
    : `首次漂移：第 ${result.first_drift_index} 轮，TtFD = ${result.ttfd}`);
  return out.join('\n');
}

module.exports = { PHASES, REGISTERS, phaseOf, computeDrift, renderSheet };
