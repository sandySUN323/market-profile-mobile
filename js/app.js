import {
  MACD_TIMEFRAMES, analyzeFibonacci, analyzeMacd, fmtPrice, makeWuCard,
  normalizeSymbol, wuCycleText,
} from './engine.js';
import { loadBundle } from './data.js';

const $ = (id) => document.getElementById(id);
const esc = (value) => String(value)
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#039;');
const clipped = (date) => String(date ?? '—').slice(0, 10);

const state = {
  symbol: 'sh000001',
  bundle: null,
  requestId: 0,
  controller: null,
  loading: false,
};

let toastTimer = 0;
let xiaomingRequestId = 0;
function toast(text) {
  const box = $('toast');
  box.textContent = text;
  box.classList.add('show');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => box.classList.remove('show'), 2600);
}

function showNotice(text) {
  const node = $('notice');
  if (!text) {
    node.hidden = true;
    node.textContent = '';
    return;
  }
  node.hidden = false;
  node.innerHTML = `<strong>提示：</strong>${esc(text)}`;
}

function errorCard(label, message) {
  return `<div class="error-card"><strong>${esc(label)}</strong>：${esc(message || '数据不足')}</div>`;
}

function zoneTone(zone) {
  if (zone === 'below') return 'tone-warn';
  if (zone === 'above' || zone === 'inside_upper') return '';
  if (zone === 'at_poc') return 'tone-neutral';
  return '';
}

function renderWu(bundle) {
  const host = $('wu-content');
  const parts = [];
  let month = null;
  let week = null;
  const inputs = [['月线', 'P240', 'month'], ['周线', 'P60', 'week']];
  for (const [label, pLabel, key] of inputs) {
    try {
      const bars = bundle.raw[label]?.bars;
      if (!bars) throw new Error(bundle.failures[label] || '行情未返回');
      const card = makeWuCard(bars, label);
      if (label === '月线') month = card; else week = card;
      const rel = Math.max(0, Math.min(100, (card.close - card.val) / (card.vah - card.val) * 100));
      const id = `wu-title-${key}`;
      parts.push(`
        <article class="wu-card" aria-labelledby="${id}">
          <div class="wu-card-head">
            <h3 id="${id}">${esc(label)} · ${pLabel}</h3>
            <span class="zone-badge ${zoneTone(card.zone)}">${esc(card.zoneText)}</span>
          </div>
          <div class="wu-metrics">
            <div class="metric-poc"><span class="metric-label">POC</span><strong class="metric-value poc">${esc(card.pocText)}</strong></div>
            <div class="metric-zone"><span class="metric-label">价值区</span><strong class="metric-value zone">${esc(card.valText)} – ${esc(card.vahText)}</strong></div>
            <div class="metric-price"><span class="metric-label">现价</span><strong class="metric-value price">${esc(card.closeText)}</strong></div>
          </div>
          <div class="zone-track" role="img" aria-label="现价${esc(card.zoneText)}，位于价值区约${rel.toFixed(0)}%位置">
            <span class="zone-marker" style="left:${rel.toFixed(1)}%"></span>
          </div>
          <p class="wu-position">${esc(card.positionText)}</p>
          <details class="wu-foot">
            <summary>口径与数值</summary>
            <p>近 ${card.barsCount} 根${esc(label)}，取最后 ${card.p} 根，B=1、Q=70%、G自动；TPO 总数 ${card.total}，实际覆盖 ${card.coveragePct.toFixed(2)}%。</p>
            <p>窗口 ${clipped(card.startDate)} → ${clipped(card.endDate)}。P240/P60 是本工具参考参数，不是 WU2198 原话参数。</p>
          </details>
        </article>
      `);
    } catch (error) {
      parts.push(errorCard(`${label} · ${pLabel}`, error?.message));
    }
  }
  const cycle = wuCycleText(month, week);
  const cycleMatch = cycle.match(/^([^：]+)：(.*)$/);
  parts.push(`<div class="cycle-card"><strong>${esc(cycleMatch?.[1] || '周期组合')}</strong><p>${esc(cycleMatch?.[2] || cycle)}</p></div>`);
  if (month) parts.push(`<p class="wu-method">${esc(month.monthHint)}</p>`);
  host.innerHTML = parts.join('');
}

function renderFib(bundle) {
  const host = $('fib-content');
  const parts = [];
  for (const label of ['月线', '周线']) {
    try {
      const bars = bundle.raw[label]?.bars;
      if (!bars) throw new Error(bundle.failures[label] || '行情未返回');
      const f = analyzeFibonacci(bars, 60);
      if (!f.ok) throw new Error(f.message);
      const moveWord = f.direction === '上升' ? '回撤' : '反弹';
      const anchor = f.direction === '上升'
        ? `${clipped(f.lowDate)} 低 ${f.low.toFixed(2)} → ${clipped(f.highDate)} 高 ${f.high.toFixed(2)}`
        : `${clipped(f.highDate)} 高 ${f.high.toFixed(2)} → ${clipped(f.lowDate)} 低 ${f.low.toFixed(2)}`;
      const rows = f.levels.map((level) => {
        const dir = level.price > f.close ? 'up' : level.price < f.close ? 'down' : 'mid';
        const role = `${level.role}${level.isNearest ? ' · 最近' : ''}`;
        const classes = [`role-${dir}`];
        if (level.isNearest) classes.push('nearest');
        if (level.isNearestSupport) classes.push('support-near');
        return `
          <tr class="${classes.join(' ')}">
            <th scope="row">${esc(level.label)}</th>
            <td class="fib-price">${esc(level.priceText)}</td>
            <td>${esc(level.distanceText)}</td>
            <td class="fib-role">${esc(role)}</td>
          </tr>`;
      }).join('');
      const ext = f.extensions.map((item) => `<span class="extension-pill">${esc(item.label)} = ${item.price.toFixed(2)}</span>`).join('');
      parts.push(`
        <article class="fib-card" aria-labelledby="fib-${label === '月线' ? 'month' : 'week'}">
          <div class="fib-head">
            <h3 id="fib-${label === '月线' ? 'month' : 'week'}">${esc(label)} · 近60根</h3>
            <span class="fib-badge ${f.direction === '上升' ? 'is-up' : ''}">${esc(f.direction)}波段 · ${esc(moveWord)} ${f.progressPct.toFixed(1)}%</span>
          </div>
          <p class="fib-anchor">${esc(anchor)}</p>
          <p class="fib-move">现价 ${f.close.toFixed(2)} · ${esc(f.zone)}</p>
          <table class="fib-table" aria-label="${esc(label)}黄金分割表">
            <colgroup><col class="col-ratio"><col class="col-price"><col class="col-distance"><col class="col-role"></colgroup>
            <thead><tr><th scope="col">回撤位</th><th scope="col">对应价位</th><th scope="col">距现价</th><th scope="col">当前角色</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
          <p class="fib-note">${esc(f.read)}</p>
          <details class="fib-extra">
            <summary>扩展位 1.272 / 1.618（点击展开）</summary>
            <div class="extension-row">${ext}</div>
            <p>${esc(f.extensionRead)}</p>
          </details>
        </article>
      `);
    } catch (error) {
      parts.push(errorCard(`${label}黄金分割`, error?.message));
    }
  }
  host.innerHTML = parts.join('');
}

function renderMacd(bundle) {
  const results = [];
  const keyFor = {
    '60分钟': 'm60', '90分钟': 'm30', '120分钟': 'm30',
    日线: '日线', 周线: '周线', 月线: '月线',
  };
  for (const timeframe of MACD_TIMEFRAMES) {
    const bars = bundle.times[timeframe];
    if (!bars) {
      results.push({
        timeframe, state: '读取失败', signalKind: 'none',
        detail: `${bundle.failures[keyFor[timeframe]] || '行情未返回'}；该周期未参与本次判断。`,
        recent: '', lastDif: null, lastDea: null, lastHist: null,
      });
      continue;
    }
    try {
      results.push(analyzeMacd(bars, timeframe));
    } catch (error) {
      results.push({
        timeframe, state: '读取失败', signalKind: 'none',
        detail: error?.message || '计算失败', recent: '', lastDif: null, lastDea: null, lastHist: null,
      });
    }
  }

  const active = results.filter((r) => !['无当前信号', '数据不足', '读取失败'].includes(r.state));
  const summaryNode = $('macd-summary');
  if (active.length) {
    summaryNode.className = `macd-summary${active.every((r) => r.signalKind === 'top') ? ' is-top' : ''}`;
    summaryNode.innerHTML = `
      <p class="eyebrow">当前结构信号</p>
      <strong>${active.map((r) => `${esc(r.timeframe)} · ${esc(r.state)}`).join(' / ')}</strong>
      <p class="summary-sub">${esc(active.length === 1 ? active[0].detail : '多个周期同时出现当前结构信号，请分别查看下方依据。')}</p>`;
  } else {
    summaryNode.className = 'macd-summary is-quiet';
    summaryNode.innerHTML = '<p class="eyebrow">当前结构信号</p><strong>六周期暂无本轮新信号</strong><p class="summary-sub">最近一次历史确认见各周期，不当作当前信号。</p>';
  }

  $('macd-content').innerHTML = results.map((r) => {
    const activeRow = !['无当前信号', '数据不足', '读取失败'].includes(r.state);
    const top = r.signalKind === 'top';
    const cls = `macd-row${activeRow ? ' is-active' : ''}${activeRow && top ? ' is-top' : ''}`;
    const sub = activeRow ? r.detail : (r.state === '读取失败' ? r.detail : (r.recent || r.detail));
    let values = '';
    if (Number.isFinite(r.lastDif)) {
      values = `<p class="macd-values">DIF ${r.lastDif.toFixed(4)} · DEA ${r.lastDea.toFixed(4)} · 柱 ${r.lastHist.toFixed(4)}</p>`;
    }
    return `
      <article class="${cls}">
        <span class="macd-dot" aria-hidden="true"></span>
        <div class="macd-main">
          <div class="macd-title"><h3>${esc(r.timeframe)}</h3><span class="state">${esc(r.state)}</span></div>
          <p class="macd-sub">${esc(sub)}</p>
          <details>
            <summary>判定依据</summary>
            <p>${esc(r.detail || '暂无更多说明。')}</p>
            ${activeRow ? `<p>${esc(r.recent)}</p>` : ''}
            ${values}
          </details>
        </div>
      </article>`;
  }).join('');
}

function formatArticleTime(value) {
  return String(value ?? '').slice(0, 16).replace('T', ' ');
}

function articleFreshness(publishedAt) {
  const publishedDate = String(publishedAt ?? '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(publishedDate)) return { className: '', text: '' };
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
  if (publishedDate === today) return { className: 'is-today', text: '今日已更新' };
  return {
    className: 'is-fallback',
    text: `今日尚未更新 · 显示最近一篇（${publishedDate}）`,
  };
}

function renderXiaoming(data) {
  const host = $('xiaoming-content');
  if (!data || !Array.isArray(data.items) || !data.items.length) {
    throw new Error('还没有已归档的公众号文章');
  }
  const item = data.items[0];
  if (!item.title || !Array.isArray(item.paragraphs) || !item.paragraphs.length) {
    throw new Error('文章数据不完整');
  }
  const paragraphs = item.paragraphs.map((text, index) => {
    const value = String(text);
    let cls = '';
    if (index === 0 && value.length <= 40 && !/[。；]/.test(value)) cls = ' class="wx-lead"';
    else if (/^总结[：:]/.test(value)) cls = ' class="wx-takeaway"';
    return `<p${cls}>${esc(value)}</p>`;
  }).join('');
  const others = data.items.slice(1).map((entry) => `
    <li><a href="${esc(entry.url)}" target="_blank" rel="noopener noreferrer">
      <strong>${esc(entry.title)}</strong>
      <span>${esc(formatArticleTime(entry.publishedAt))} · ${esc(entry.account || data.source?.name || '')}</span>
    </a></li>`).join('');
  const history = others
    ? `<details class="xm-history"><summary>往期文章（${data.items.length - 1}篇）</summary><ul>${others}</ul></details>`
    : '';
  const freshness = articleFreshness(item.publishedAt);
  $('xiaoming-source').textContent = `公众号 · ${item.account || data.source?.name || ''}`;
  host.innerHTML = `
    <article class="xiaoming-card" aria-labelledby="xiaoming-title">
      <div class="xiaoming-top">
        <span class="wx-kicker">公众号原文 · 第三方观点</span>
        <time class="xiaoming-time" datetime="${esc(item.publishedAt)}">${esc(formatArticleTime(item.publishedAt))}</time>
        <span class="wx-freshness ${freshness.className}">${esc(freshness.text)}</span>
      </div>
      <h3 id="xiaoming-title">${esc(item.title)}</h3>
      <p class="xiaoming-byline">来源：${esc(item.account || data.source?.name || '')} · 作者：${esc(item.author || '')}</p>
      <div class="xiaoming-body">${paragraphs}</div>
      <div class="xiaoming-actions">
        <a class="wx-original" href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">查看原文</a>
        <span class="wx-updated">页面数据抓取于 ${esc(formatArticleTime(data.updatedAt))}</span>
      </div>
    </article>
    ${history}`;
}

function renderXiaomingError(error) {
  $('xiaoming-source').textContent = '微信公众号原文摘录';
  $('xiaoming-content').innerHTML = `
    <div class="wx-unavailable">
      <strong>小明盘后暂时未能读取</strong>
      <p>${esc(error?.message || '文章数据不可用')}。这里不会用旧文章冒充今天的更新；网络恢复后重新打开本页即可。</p>
    </div>`;
}

async function loadXiaoming() {
  const requestId = ++xiaomingRequestId;
  try {
    const resource = new URL('../data/xiaoming.json', import.meta.url);
    const response = await fetch(resource, { cache: 'no-store' });
    if (!response.ok) throw new Error(`文章数据读取失败（HTTP ${response.status}）`);
    const data = await response.json();
    if (requestId !== xiaomingRequestId) return;
    renderXiaoming(data);
  } catch (error) {
    if (requestId !== xiaomingRequestId) return;
    renderXiaomingError(error);
  }
}

function renderMeta(bundle) {
  const parts = [];
  if (bundle.name && bundle.name !== bundle.symbol) parts.push(`<span class="meta-strong">${esc(bundle.name)}</span>`);
  parts.push(esc(bundle.symbol));
  const latest = bundle.times['日线']?.at(-1)?.date || bundle.times['周线']?.at(-1)?.date || '—';
  parts.push(`截至 ${esc(clipped(latest))}`);
  parts.push(esc(bundle.source));
  parts.push(`读取 ${bundle.at.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })}`);
  $('quote-meta').innerHTML = parts.join(' · ');
  document.title = `${bundle.name || bundle.symbol} · 四度空间·增强版`;
}

function renderAll(bundle) {
  renderWu(bundle);
  renderFib(bundle);
  renderMacd(bundle);
  renderMeta(bundle);
  document.querySelectorAll('.quick-chip').forEach((chip) => {
    chip.classList.toggle('is-active', chip.dataset.symbol === bundle.symbol);
  });
  const names = { month: '月线', week: '周线', day: '日线', m60: '60分钟', m30: '30分钟' };
  const failed = Object.keys(bundle.failures).map((key) => names[key] || key);
  if (failed.length) {
    showNotice(`部分行情未读取：${failed.join('、')}。其余模块仍按已返回的数据显示，未成功项不作判断。`);
  } else {
    showNotice('');
  }
}

function setLoading(loading) {
  state.loading = loading;
  const button = $('refresh-button');
  button.disabled = loading;
  button.textContent = loading ? '读取中…' : '刷新';
  $('main-content').setAttribute('aria-busy', loading ? 'true' : 'false');
  if (loading) $('quote-meta').textContent = '正在读取行情…';
}

async function refresh(symbolText, force = true) {
  let symbol;
  try {
    symbol = normalizeSymbol(symbolText);
  } catch (error) {
    showNotice(error.message);
    toast(error.message);
    return;
  }
  const requestId = ++state.requestId;
  state.controller?.abort();
  state.controller = new AbortController();
  const signal = state.controller.signal;
  setLoading(true);
  showNotice('');
  try {
    const bundle = await loadBundle(symbol, { force, signal });
    if (requestId !== state.requestId) return;
    const anyData = Object.values(bundle.raw).some(Boolean);
    if (!anyData && state.bundle) {
      const names = { month: '月线', week: '周线', day: '日线', m60: '60分钟', m30: '30分钟' };
      const failed = Object.keys(bundle.failures).map((key) => names[key] || key).join('、');
      showNotice(`本次行情读取失败（${failed}）。当前保留上一次成功结果，未将其冒充新数据。`);
      toast('行情读取失败，已保留上次结果');
      $('quote-meta').textContent = `读取失败 · 保留 ${state.bundle.at.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })} 的结果`;
      return;
    }
    state.symbol = symbol;
    state.bundle = bundle;
    $('symbol-input').value = symbol;
    renderAll(bundle);
    if (!anyData) {
      showNotice('全部行情读取失败。请检查手机网络后点“刷新”重试。');
      toast('行情读取失败');
    }
  } catch (error) {
    if (error?.name === 'AbortError') return;
    if (requestId !== state.requestId) return;
    showNotice(`行情读取失败：${error?.message || '网络错误'}。当前保留上一次成功结果。`);
    toast('行情读取失败');
  } finally {
    if (requestId === state.requestId) setLoading(false);
  }
}

function bindEvents() {
  $('symbol-form').addEventListener('submit', (event) => {
    event.preventDefault();
    refresh($('symbol-input').value, true);
    loadXiaoming();
  });
  for (const chip of document.querySelectorAll('.quick-chip')) {
    chip.addEventListener('click', () => {
      $('symbol-input').value = chip.dataset.symbol;
      refresh(chip.dataset.symbol, true);
    });
  }
  for (const link of document.querySelectorAll('.anchor-link')) {
    link.addEventListener('click', () => {
      document.querySelectorAll('.anchor-link').forEach((item) => item.classList.toggle('active', item === link));
    });
  }
  window.addEventListener('offline', () => toast('已离线：可打开应用，但不能获取新行情'));
}

function setupSectionHighlight() {
  const links = [...document.querySelectorAll('.anchor-link')];
  const ids = ['wu', 'fib', 'macd', 'xiaoming'];
  let queued = false;
  const update = () => {
    queued = false;
    const marker = Math.min(240, window.innerHeight * 0.33);
    let active = ids[0];
    for (const id of ids) {
      if ($(id).getBoundingClientRect().top <= marker) active = id;
    }
    links.forEach((link) => link.classList.toggle('active', link.dataset.section === active));
  };
  const request = () => {
    if (queued) return;
    queued = true;
    window.requestAnimationFrame(update);
  };
  window.addEventListener('scroll', request, { passive: true });
  window.addEventListener('resize', request);
  update();
}

if ('serviceWorker' in navigator
  && (location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname))) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
      .then((registration) => registration.update())
      .catch(() => {});
  });
}

bindEvents();
setupSectionHighlight();
refresh('sh000001', true);
loadXiaoming();
// An installed home-screen app can be resumed without a full page reload.
// Re-read the static article snapshot whenever it becomes visible again.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') loadXiaoming();
});
window.addEventListener('pageshow', (event) => {
  if (event.persisted) loadXiaoming();
});
// While the page stays open, keep checking the small published snapshot. The
// data is updated by the background GitHub Action, not generated in-browser.
window.setInterval(() => {
  if (document.visibilityState === 'visible') loadXiaoming();
}, 5 * 60 * 1000);
