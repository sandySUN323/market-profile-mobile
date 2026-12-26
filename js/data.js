// Browser-only data access for Tencent's public K-line endpoints.
// The newer fqkline endpoint is primary because the older host intermittently
// returns an upstream 501; the old host remains a fallback.

import { aggregateIntraday, normalizeSymbol } from './engine.js';

const NEW_KLINE = 'https://proxy.finance.qq.com/ifzqgtimg/appstock/app/newfqkline/get';
const OLD_KLINE = 'https://web.ifzq.gtimg.cn/appstock/app/fqkline/get';
const MINUTE_HOSTS = [
  'https://ifzq.gtimg.cn/appstock/app/kline/mkline',
  'https://web.ifzq.gtimg.cn/appstock/app/kline/mkline',
];
const PERIOD_KEY = { 月线: 'month', 周线: 'week', 日线: 'day' };
const TTL_MS = 60_000;
const cache = new Map();

export function clearCache() {
  cache.clear();
}

export class MarketDataError extends Error {}

const sleep = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) {
    reject(new DOMException('Aborted', 'AbortError'));
    return;
  }
  const timer = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => {
    clearTimeout(timer);
    reject(new DOMException('Aborted', 'AbortError'));
  }, { once: true });
});

async function fetchJson(url, { signal, attempts = 2 } = {}) {
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const response = await fetch(url, { signal, cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const payload = await response.json();
      if (!payload || typeof payload !== 'object') throw new Error('返回不是 JSON 对象');
      return payload;
    } catch (error) {
      if (error?.name === 'AbortError') throw error;
      lastError = error;
      if (attempt + 1 < attempts) await sleep(600 * (attempt + 1), signal);
    }
  }
  throw new MarketDataError(`行情接口连接失败（${lastError?.message ?? '网络错误'}）`);
}

export function parseKlinePayload(payload, symbol, periodKey) {
  const node = payload?.data?.[symbol];
  if (!node || typeof node !== 'object') {
    throw new MarketDataError(payload?.msg || '腾讯行情没有返回该品种的数据');
  }
  const key = [`qfq${periodKey}`, periodKey].find((k) => Array.isArray(node[k]) && node[k].length);
  if (!key) throw new MarketDataError(payload?.msg || '腾讯行情没有返回 K 线');
  const bars = [];
  for (const item of node[key]) {
    if (!Array.isArray(item) || item.length < 6) continue;
    // Tencent order: date, open, close, high, low, volume.
    const bar = {
      date: String(item[0]),
      open: Number(item[1]), close: Number(item[2]),
      high: Number(item[3]), low: Number(item[4]), volume: Number(item[5] ?? 0),
    };
    if (Object.values(bar).slice(1).every(Number.isFinite)) bars.push(bar);
  }
  if (!bars.length) throw new MarketDataError('K 线解析为空');
  let name = symbol;
  try { name = node?.qt?.[symbol]?.[1] || symbol; } catch { /* keep code */ }
  const adjusted = key.startsWith('qfq');
  return { bars, name, source: adjusted ? '腾讯行情·前复权' : '腾讯行情·指数原始点位' };
}

export function parseMinutePayload(payload, symbol, periodKey) {
  const node = payload?.data?.[symbol];
  const rows = node?.[periodKey];
  if (!Array.isArray(rows) || !rows.length) throw new MarketDataError(payload?.msg || '腾讯分钟行情没有返回数据');
  const bars = [];
  for (const item of rows) {
    if (!Array.isArray(item) || item.length < 6) continue;
    const stamp = String(item[0]);
    if (!/^\d{12}$/.test(stamp)) continue;
    const bar = {
      date: `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)} ${stamp.slice(8, 10)}:${stamp.slice(10, 12)}`,
      open: Number(item[1]), close: Number(item[2]), high: Number(item[3]), low: Number(item[4]),
      volume: Number(item[5] ?? 0),
    };
    if (Object.values(bar).slice(1).every(Number.isFinite)) bars.push(bar);
  }
  if (!bars.length) throw new MarketDataError('分钟 K 线解析为空');
  let name = symbol;
  try { name = node?.qt?.[symbol]?.[1] || symbol; } catch { /* keep code */ }
  return { bars, name, source: '腾讯行情·分钟不复权' };
}

export async function fetchTencentKline(symbol, period, signal = undefined) {
  const periodKey = PERIOD_KEY[period];
  const query = `${symbol},${periodKey},1990-01-01,2030-12-31,1000,qfq`;
  const url = `${NEW_KLINE}?param=${encodeURIComponent(query)}`;
  try {
    const payload = await fetchJson(url, { signal, attempts: 2 });
    return parseKlinePayload(payload, symbol, periodKey);
  } catch (newError) {
    if (newError?.name === 'AbortError') throw newError;
    const fallback = `${OLD_KLINE}?param=${encodeURIComponent(`${symbol},${periodKey},,,1000,qfq`)}`;
    try {
      const payload = await fetchJson(fallback, { signal, attempts: 1 });
      return parseKlinePayload(payload, symbol, periodKey);
    } catch {
      throw newError;
    }
  }
}

export async function fetchTencentMinute(symbol, periodKey, signal = undefined) {
  let lastError;
  for (const host of MINUTE_HOSTS) {
    try {
      const query = `${symbol},${periodKey},,800`;
      const url = `${host}?param=${encodeURIComponent(query)}`;
      const payload = await fetchJson(url, { signal, attempts: 1 });
      return parseMinutePayload(payload, symbol, periodKey);
    } catch (error) {
      if (error?.name === 'AbortError') throw error;
      lastError = error;
    }
  }
  throw lastError ?? new MarketDataError('分钟行情读取失败');
}

async function cached(key, force, loader) {
  const hit = cache.get(key);
  if (!force && hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const value = await loader();
  cache.set(key, { at: Date.now(), value });
  return value;
}

/**
 * Fetch the five raw datasets. 90/120-minute bars are derived from m30 with
 * trading-day resets (3 and 4 bars per group), not from the wall timestamp.
 */
export async function loadBundle(symbolInput, { force = false, signal } = {}) {
  const symbol = normalizeSymbol(symbolInput);
  const failures = {};
  const jobs = [
    ['月线', () => cached(`${symbol}:month`, force, () => fetchTencentKline(symbol, '月线', signal))],
    ['周线', () => cached(`${symbol}:week`, force, () => fetchTencentKline(symbol, '周线', signal))],
    ['日线', () => cached(`${symbol}:day`, force, () => fetchTencentKline(symbol, '日线', signal))],
    ['m60', () => cached(`${symbol}:m60`, force, () => fetchTencentMinute(symbol, 'm60', signal))],
    ['m30', () => cached(`${symbol}:m30`, force, () => fetchTencentMinute(symbol, 'm30', signal))],
  ];
  const entries = await Promise.all(jobs.map(async ([key, loader]) => {
    try { return [key, await loader()]; } catch (error) {
      if (error?.name === 'AbortError') throw error;
      failures[key] = error?.message || '读取失败';
      return [key, null];
    }
  }));
  const raw = Object.fromEntries(entries);
  let name = symbol;
  for (const value of Object.values(raw)) {
    if (value?.name && value.name !== symbol) { name = value.name; break; }
  }
  return {
    symbol, name, raw, failures,
    source: raw['月线']?.source ?? raw['周线']?.source ?? raw['日线']?.source ?? '腾讯行情',
    at: new Date(),
    times: {
      '60分钟': raw.m60?.bars ?? null,
      '90分钟': raw.m30?.bars ? aggregateIntraday(raw.m30.bars, 3) : null,
      '120分钟': raw.m30?.bars ? aggregateIntraday(raw.m30.bars, 4) : null,
      '日线': raw['日线']?.bars ?? null,
      '周线': raw['周线']?.bars ?? null,
      '月线': raw['月线']?.bars ?? null,
    },
  };
}
