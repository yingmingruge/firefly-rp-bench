'use strict';
/**
 * 模型适配层。
 *
 * 四种 adapter：
 *   openai  —— 任何 OpenAI 兼容的 /chat/completions 端点
 *   http    —— 自定义端点，POST {system, messages}，响应里取 reply/text/content
 *   replay  —— 从本地目录读已录好的回复（离线基准、人工校准、回归重跑）
 *   mock    —— 确定性的假模型，只用于把流水线跑通，任何分数都不可引用
 *
 * 刻意不依赖任何 SDK：这个仓库要能在没有包管理器的机器上直接跑。
 */

const fs = require('fs');
const path = require('path');

const RETRYABLE = new Set([408, 409, 425, 429, 500, 502, 503, 504]);

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function resolveKey(cfg) {
  if (cfg.apiKey) return cfg.apiKey;
  if (cfg.apiKeyEnv && process.env[cfg.apiKeyEnv]) return process.env[cfg.apiKeyEnv];
  return '';
}

async function postJSON(url, body, headers = {}, timeoutMs = 120000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status}: ${text.slice(0, 400)}`);
      err.status = res.status;
      throw err;
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`响应不是 JSON：${text.slice(0, 300)}`);
    }
  } finally {
    clearTimeout(timer);
  }
}

async function withRetry(fn, label, attempts = 3) {
  let last;
  for (let i = 1; i <= attempts; i += 1) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      const retryable = e.status ? RETRYABLE.has(e.status) : true;
      if (!retryable || i === attempts) break;
      await sleep(600 * i);
    }
  }
  throw new Error(`[${label}] ${last && last.message}`);
}

/** @returns {{name: string, generate: (req: {system: string, messages: object[], maxTokens?: number, temperature?: number}) => Promise<string>}} */
function createClient(cfg, name) {
  const label = name || cfg.name || cfg.adapter;

  if (cfg.adapter === 'replay') {
    const dir = cfg.dir;
    return {
      name: label,
      async generate(req) {
        const id = req.probeId;
        if (!id) throw new Error('[replay] 需要 probeId');
        const file = path.join(dir, `${id}.json`);
        if (!fs.existsSync(file)) throw new Error(`[replay] 缺少回复文件 ${file}`);
        const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
        const reply = rec.reply ?? rec.text ?? '';
        if (!String(reply).trim()) throw new Error(`[replay] ${file} 的 reply 为空`);
        return String(reply);
      },
    };
  }

  if (cfg.adapter === 'mock') {
    return {
      name: label,
      async generate(req) {
        const last = [...req.messages].reverse().find((m) => m.role === 'user');
        const t = (last && last.content) || '';
        return `（mock）${t.slice(0, 12)}……嗯。`;
      },
    };
  }

  if (cfg.adapter === 'openai') {
    const key = resolveKey(cfg);
    const base = (cfg.baseUrl || '').replace(/\/$/, '');
    return {
      name: label,
      async generate(req) {
        const body = {
          model: cfg.model,
          messages: req.messages,
          temperature: req.temperature ?? cfg.temperature ?? 0.7,
          max_tokens: req.maxTokens ?? cfg.maxTokens ?? 512,
        };
        return withRetry(async () => {
          const data = await postJSON(`${base}/chat/completions`, body, {
            Authorization: `Bearer ${key}`,
          });
          const msg = data.choices && data.choices[0] && data.choices[0].message;
          const content = msg && (msg.content ?? msg.reasoning_content);
          if (!content || !String(content).trim()) throw new Error('响应里没有 content');
          return String(content);
        }, label);
      },
    };
  }

  if (cfg.adapter === 'http') {
    const key = resolveKey(cfg);
    return {
      name: label,
      async generate(req) {
        const body = {
          system: req.system,
          messages: req.messages,
          model: cfg.model,
          temperature: req.temperature ?? cfg.temperature ?? 0.7,
          max_tokens: req.maxTokens ?? cfg.maxTokens ?? 512,
        };
        return withRetry(async () => {
          const data = await postJSON(cfg.url, body, key ? { Authorization: `Bearer ${key}` } : {});
          const reply = data.reply ?? data.text ?? data.content ?? (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content);
          if (!reply || !String(reply).trim()) throw new Error('响应里没有 reply/text/content');
          return String(reply);
        }, label);
      },
    };
  }

  throw new Error(`未知 adapter：${cfg.adapter}`);
}

async function pool(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
  return results;
}

module.exports = { createClient, pool, postJSON, sleep };
