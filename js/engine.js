// Pure calculation modules for the mobile page. No DOM or network access.
// The Python desktop modules remain the reference implementation for tests.

export const ALIASES = {
  '上证指数': 'sh000001',
  '上证': 'sh000001',
  '上证综指': 'sh000001',
  '深证成指': 'sz399001',
  '深成指': 'sz399001',
  '创业板指': 'sz399006',
  '沪深300': 'sh000300',
  '科创50': 'sh000688',
};

export const FIB_RATIOS = [0.236, 0.382, 0.5, 0.618, 0.786];
export const FIB_EXTENSIONS = [1.272, 1.618];
export const MACD_TIMEFRAMES = ['60分钟', '90分钟', '120分钟', '日线', '周线', '月线'];
export const CONFIRM_RECENT_BARS = 5;

export function normalizeSymbol(text) {
  const raw = String(text ?? '').trim().toLowerCase().replace(/\s+/g, '');
  if (ALIASES[raw]) return ALIASES[raw];
  if (/^(sh|sz|bj)\d{6}$/.test(raw)) return raw;
  if (/^\d{6}$/.test(raw)) {
    // Numeric 000001 is the Shenzhen stock; Shanghai Composite requires sh000001.
    return ('569'.includes(raw[0]) ? 'sh' : 'sz') + raw;
  }
  throw new Error('请输入6位股票代码（如600004），或 sh000001、sz399001、上证指数等。');
}

export function priceDecimals(step) {
  if (step >= 1) return 2;
  return Math.min(4, Math.max(2, Math.ceil(-Math.log10(step)) + 1));
}

export function fmtPrice(x, step) {
  return Number(x).toFixed(priceDecimals(step));
}

export function formatMetric(x) {
  const ax = Math.abs(x);
  if (ax >= 1000) return Math.round(x).toLocaleString('en-US');
  if (ax >= 100) return x.toFixed(1);
  return x.toFixed(2);
}

/**
 * TPO profile ending at the last bar of the supplied window.
 * Mirrors app_core.make_profile (P = partitions, B = barsPerPartition).
 */
export function makeProfile(
  bars,
  partitions,
  barsPerPartition = 1,
  step = 0,
  valueAreaPct = 70,
  tick = 0.01,
  targetRows = 20,
  maxRows = 120,
) {
  const n = partitions * barsPerPartition;
  if (partitions < 3 || partitions > 300) throw new Error('分区数 P 应在 3–300 之间');
  if (barsPerPartition < 1 || barsPerPartition > 30) throw new Error('每字母 K 线数 B 应在 1–30 之间');
  if (bars.length < n) throw new Error(`历史仅 ${bars.length} 根，不足以计算 P=${partitions}`);
  if (!(valueAreaPct > 0 && valueAreaPct < 100)) throw new Error('价值区比例应在 0–100% 之间');
  const window = bars.slice(-n);
  const lows = [];
  const highs = [];
  for (let g = 0; g < partitions; g += 1) {
    const group = window.slice(g * barsPerPartition, (g + 1) * barsPerPartition);
    lows.push(Math.min(...group.map((b) => b.low)));
    highs.push(Math.max(...group.map((b) => b.high)));
  }
  const lo = Math.min(...lows);
  const hi = Math.max(...highs);
  if (lo <= 0) throw new Error('价格必须为正数');
  if (step < 0) throw new Error('格值 G 不能为负');
  if (step === 0) {
    step = Math.ceil((hi - lo) / targetRows / tick - 1e-10) * tick;
    step = Math.max(step, tick);
  }
  const nrows = Math.floor((hi - lo) / step + 0.0001) + 1;
  if (nrows > maxRows) throw new Error(`当前格值会产生 ${nrows} 档，超过显示上限 ${maxRows}`);
  const lowIdx = lows.map((x) => Math.floor((x - lo) / step + 0.0001));
  const highIdx = highs.map((x) => Math.floor((x - lo) / step + 0.0001));
  const rows = Array.from({ length: nrows }, (_, i) => ({
    index: i,
    price: lo + (i + 0.5) * step,
    count: 0,
    parts: [],
  }));
  for (let j = 0; j < partitions; j += 1) {
    for (let r = Math.max(lowIdx[j], 0); r <= Math.min(highIdx[j], nrows - 1); r += 1) {
      rows[r].parts.push(j);
      rows[r].count += 1;
    }
  }
  const total = rows.reduce((s, r) => s + r.count, 0);
  const mid = (nrows - 1) / 2;
  let pocIndex = 0;
  for (let r = 1; r < nrows; r += 1) {
    if (rows[r].count > rows[pocIndex].count
      || (rows[r].count === rows[pocIndex].count && Math.abs(r - mid) < Math.abs(pocIndex - mid))) {
      pocIndex = r;
    }
  }
  let vlo = pocIndex;
  let vhi = pocIndex;
  let covered = rows[pocIndex].count;
  const target = total * valueAreaPct / 100;
  while (covered < target && (vhi < nrows - 1 || vlo > 0)) {
    const up = [vhi + 1, vhi + 2].filter((r) => r < nrows).reduce((s, r) => s + rows[r].count, 0);
    const down = [vlo - 2, vlo - 1].filter((r) => r >= 0).reduce((s, r) => s + rows[r].count, 0);
    if (vhi >= nrows - 1 || (vlo > 0 && down > up)) {
      for (let k = 0; k < 2; k += 1) {
        if (vlo > 0) {
          vlo -= 1;
          covered += rows[vlo].count;
        }
      }
    } else {
      for (let k = 0; k < 2; k += 1) {
        if (vhi < nrows - 1) {
          vhi += 1;
          covered += rows[vhi].count;
        }
      }
    }
  }
  const val = lo + vlo * step;
  const vah = lo + (vhi + 1) * step;
  return {
    partitions, barsPerPartition, step, low: lo, high: hi, rows, total,
    pocIndex, poc: rows[pocIndex].price, val, vah, covered,
    coveragePct: covered / total * 100, close: window[window.length - 1].close,
    startDate: window[0].date, endDate: window[window.length - 1].date,
  };
}

export function zoneOf(profile) {
  const price = profile.close;
  if (price > profile.vah) return 'above';
  if (price < profile.val) return 'below';
  if (Math.abs(price - profile.poc) < profile.step * 0.25) return 'at_poc';
  return price < profile.poc ? 'inside_lower' : 'inside_upper';
}

export const ZONE_SHORT = {
  above: '价值区上方',
  below: '价值区下方',
  at_poc: '贴近 POC',
  inside_lower: '价值区内下半区',
  inside_upper: '价值区内上半区',
};

function wuPositionText(profile, zone) {
  const pct = (profile.close / profile.val - 1) * 100;
  if (zone === 'below') return `较下沿低 ${Math.abs(pct).toFixed(2)}%；先等止跌或收复下沿，不能把超跌本身当买点。`;
  if (zone === 'above') return `较上沿高 ${((profile.close / profile.vah - 1) * 100).toFixed(2)}%；大级别偏强，但已非价值区下方低吸位置。`;
  if (zone === 'inside_lower') return '现价靠近价值区下沿，仍在区内；失守下沿才进入超跌观察。';
  if (zone === 'inside_upper') return '现价位于价值区上半区；上沿是上方压力，跌回 POC 下方转弱。';
  return '现价贴近 POC，处于区间中枢附近；向上看 VAH、向下看 VAL。';
}

function wuMonthHint(zone) {
  if (zone === 'below') return '长周期提示：月线在价值区下方，可列入 WU 式超跌观察区；等待止跌/收复下沿确认。';
  if (zone === 'above') return '长周期提示：月线已站上价值区上沿，大周期偏强，但已离开 WU 式低吸区，追高需谨慎。';
  return '长周期提示：月线仍在价值区内，属于大级别价值区间内的观察状态。';
}

export function makeWuCard(bars, label) {
  const p = label === '月线' ? 240 : 60;
  const prof = makeProfile(bars, p, 1, 0, 70);
  const zone = zoneOf(prof);
  return {
    label, p,
    poc: prof.poc,
    pocText: fmtPrice(prof.poc, prof.step),
    val: prof.val,
    vah: prof.vah,
    valText: fmtPrice(prof.val, prof.step),
    vahText: fmtPrice(prof.vah, prof.step),
    step: prof.step,
    close: prof.close,
    closeText: fmtPrice(prof.close, prof.step),
    zone,
    zoneText: ZONE_SHORT[zone],
    positionText: wuPositionText(prof, zone),
    monthHint: label === '月线' ? wuMonthHint(zone) : '',
    coveragePct: prof.coveragePct,
    total: prof.total,
    startDate: prof.startDate,
    endDate: prof.endDate,
    barsCount: bars.length,
  };
}

export function wuCycleText(month, week) {
  if (month && week) {
    if (month.zone === 'below' && week.zone === 'below') {
      return '周期共振：周线、月线均在价值区下方，超跌观察级别增大；仍需右侧止跌确认。';
    }
    if (month.zone === 'above' && week.zone === 'above') {
      return '周期共振：周线、月线均在价值区上方，强势共振但已非低位价值买点。';
    }
    return '周期组合：月线与周线所处位置不一致，属于震荡 / 过渡，等待周期方向靠拢。';
  }
  return '有一个长周期参考缺失，暂不能判断周期组合。';
}

export function analyzeFibonacci(bars, lookback = 60) {
  if (!bars || bars.length < 2) return { ok: false, message: '没有可分析的 K 线窗口' };
  const window = bars.slice(-lookback);
  const n = window.length;
  if (n < 5) return { ok: false, message: `仅有 ${n} 根 K 线，不足以识别波段` };
  let loI = 0;
  let hiI = 0;
  for (let i = 1; i < n; i += 1) {
    if (window[i].low < window[loI].low) loI = i;
    if (window[i].high > window[hiI].high) hiI = i;
  }
  const low = window[loI].low;
  const high = window[hiI].high;
  const close = window[n - 1].close;
  if (high <= low) return { ok: false, message: '窗口内最高等于最低，无法计算黄金分割' };
  const span = high - low;
  const windowPct = (close - low) / span * 100;
  let direction;
  let progress;
  let zone;
  let read;
  let extensionRead;
  const levels = [];
  const extensions = [];
  if (loI < hiI) {
    direction = '上升';
    progress = (high - close) / span * 100;
    for (const ratio of FIB_RATIOS) {
      levels.push({ ratio, label: `${(ratio * 100).toFixed(1)}%`, price: high - span * ratio });
    }
    for (const ratio of FIB_EXTENSIONS) {
      extensions.push({ ratio, label: `${(ratio * 100).toFixed(1)}%`, price: low + span * ratio });
    }
    if (progress < 23.6) {
      zone = '23.6%以内的浅回撤';
      read = '回撤不足23.6%，原上升波段最强；只要不跌破23.6%档，趋势惯性仍占优。';
    } else if (progress < 38.2) {
      zone = '23.6%–38.2%的强势回撤区';
      read = '在38.2%以上完成的回撤通常视为强势整理；38.2%是下方第一道回撤支撑。';
    } else if (progress < 50) {
      zone = '38.2%–50%的正常回撤区';
      read = '已回吐38.2%以上但仍守住50%，属于正常回撤；重新收复38.2%才恢复强势节奏。';
    } else if (progress < 61.8) {
      zone = '50%–61.8%的中等回撤区';
      read = '跌破50%后多头优势减弱；61.8%是多头最后的重要防守，失守则回撤转深。';
    } else if (progress < 78.6) {
      zone = '61.8%–78.6%的深度回撤区';
      read = '回撤已深，原上升波段明显转弱；78.6%是靠近起点的最后回撤防线。';
    } else {
      zone = '78.6%以上的深度回撤/接近起点';
      read = '几乎回吐整段涨幅，原上升波段结构已失效，不能再按浅回撤多头思路处理。';
    }
    extensionRead = `若收复前高 ${high.toFixed(2)}，向上扩展参考 1.272=${(low + span * 1.272).toFixed(2)}、1.618=${(low + span * 1.618).toFixed(2)}。`;
  } else {
    direction = '下降';
    progress = (close - low) / span * 100;
    for (const ratio of FIB_RATIOS) {
      levels.push({ ratio, label: `${(ratio * 100).toFixed(1)}%`, price: low + span * ratio });
    }
    for (const ratio of FIB_EXTENSIONS) {
      extensions.push({ ratio, label: `${(ratio * 100).toFixed(1)}%`, price: high - span * ratio });
    }
    if (progress < 23.6) {
      zone = '23.6%以内的弱反弹';
      read = '反抽不足23.6%，下降波段仍占主导；23.6%是第一道反弹压力。';
    } else if (progress < 38.2) {
      zone = '23.6%–38.2%的弱反弹区';
      read = '反弹仍受38.2%压制，只像弱势反抽；站上38.2%才进入正常反弹。';
    } else if (progress < 50) {
      zone = '38.2%–50%的反弹修复区';
      read = '已收复38.2%但仍未过半，属于反弹修复；50%是多空强弱的中位分界。';
    } else if (progress < 61.8) {
      zone = '50%–61.8%的较强反弹区';
      read = '反弹已站上50%，空头优势明显减弱；61.8%是空头最后的重要压力。';
    } else if (progress < 78.6) {
      zone = '61.8%–78.6%的强势反弹区';
      read = '反弹已收复61.8%，原下降波段结构受到挑战；上方78.6%是强压力。';
    } else {
      zone = '78.6%以上的强反转区';
      read = '几乎收复整段跌幅，原下降波段结构失效，不能再按弱反弹处理。';
    }
    extensionRead = `若跌破前低 ${low.toFixed(2)}，下扩展参考 1.272=${(high - span * 1.272).toFixed(2)}、1.618=${(high - span * 1.618).toFixed(2)}。`;
  }
  const below = levels.filter((x) => x.price <= close);
  const above = levels.filter((x) => x.price >= close);
  const support = below.length ? below.reduce((a, b) => (b.price > a.price ? b : a)) : { label: '起点低位', price: low };
  const resistance = above.length ? above.reduce((a, b) => (b.price < a.price ? b : a)) : { label: '前高', price: high };
  for (const level of levels) {
    level.priceText = level.price.toFixed(2);
    level.distancePct = (level.price / close - 1) * 100;
    level.distanceText = `${level.distancePct >= 0 ? '+' : ''}${level.distancePct.toFixed(1)}%`;
    if (level.price > close) level.role = '上方压力';
    else if (level.price < close) level.role = '下方支撑';
    else level.role = '贴近现价';
    level.isNearestSupport = level.label === support.label;
    level.isNearestResistance = level.label === resistance.label;
    level.isNearest = level.isNearestSupport || level.isNearestResistance;
  }
  return {
    ok: true, lookback, direction, low, high, lowDate: window[loI].date, highDate: window[hiI].date,
    lastDate: window[n - 1].date, close, progressPct: progress, windowPct, zone, levels, extensions,
    support, resistance, read, extensionRead, barsUsed: n,
  };
}

export function ema(values, period) {
  const alpha = 2 / (period + 1);
  const out = [];
  for (let i = 0; i < values.length; i += 1) {
    out.push(i === 0 ? values[i] : alpha * values[i] + (1 - alpha) * out[i - 1]);
  }
  return out;
}

export function macdSeries(close) {
  const e12 = ema(close, 12);
  const e26 = ema(close, 26);
  const dif = e12.map((v, i) => v - e26[i]);
  const dea = ema(dif, 9);
  return { dif, dea, hist: dif.map((v, i) => v - dea[i]) };
}

export function twoSignificantTrunc(value) {
  if (value === 0 || !Number.isFinite(value)) return value;
  const unit = 10 ** (Math.floor(Math.log10(Math.abs(value))) - 1);
  return Math.trunc(value / unit) * unit;
}

function makePhases(bars, dif, dea) {
  const hist = dif.map((v, i) => v - dea[i]);
  const phases = [];
  let s = 0;
  while (s < hist.length) {
    const sign = hist[s] > 0 ? 1 : -1;
    let e = s;
    while (e + 1 < hist.length && ((hist[e + 1] > 0) === (hist[e] > 0))) e += 1;
    let extremeIndex = s;
    if (sign > 0) {
      for (let k = s; k <= e; k += 1) if (dif[k] > dif[extremeIndex]) extremeIndex = k;
    } else {
      for (let k = s; k <= e; k += 1) if (dif[k] < dif[extremeIndex]) extremeIndex = k;
    }
    const closes = bars.slice(s, e + 1).map((b) => b.close);
    phases.push({
      sign, start: s, end: e,
      priceExtreme: sign > 0 ? Math.max(...closes) : Math.min(...closes),
      difExtreme: dif[extremeIndex], difExtremeIndex: extremeIndex, alive: e === bars.length - 1,
    });
    s = e + 1;
  }
  return phases;
}

function latestDivergence(phases) {
  let latest = null;
  for (let i = 0; i < phases.length; i += 1) {
    const phase = phases[i];
    const earlier = phases.slice(0, i).filter((q) => q.sign === phase.sign);
    if (earlier.length) {
      const prev = earlier[earlier.length - 1];
      let direct;
      let gap = false;
      if (phase.sign > 0) {
        direct = phase.priceExtreme > prev.priceExtreme && phase.difExtreme < prev.difExtreme;
        if (!direct && earlier.length >= 2) {
          const older = earlier[earlier.length - 2];
          gap = phase.priceExtreme > older.priceExtreme
            && older.priceExtreme > prev.priceExtreme
            && phase.difExtreme > prev.difExtreme
            && phase.difExtreme < older.difExtreme;
        }
      } else {
        direct = phase.priceExtreme < prev.priceExtreme && phase.difExtreme > prev.difExtreme;
        if (!direct && earlier.length >= 2) {
          const older = earlier[earlier.length - 2];
          gap = phase.priceExtreme < older.priceExtreme
            && older.priceExtreme < prev.priceExtreme
            && phase.difExtreme < prev.difExtreme
            && phase.difExtreme > older.difExtreme;
        }
      }
      if (direct || gap) {
        latest = {
          sign: phase.sign, phase, kind: direct ? '直接' : '隔峰',
          prevPriceExtreme: prev.priceExtreme, prevDifExtreme: prev.difExtreme,
        };
      }
    }
  }
  return latest;
}

const shortDate = (date) => String(date).slice(0, 10);
const fmtD = (x) => Number(x).toFixed(4);
const fmtP = (x) => Number(x).toFixed(2);

export function analyzeMacd(bars, timeframe) {
  const base = { timeframe, lastDate: bars?.length ? bars[bars.length - 1].date : '—', barsCount: bars?.length ?? 0 };
  if (!bars || bars.length < 40) {
    return {
      ...base, state: '数据不足', signalKind: 'none',
      detail: `仅 ${bars?.length ?? 0} 根，MACD需要更多历史`, recent: '—',
      lastDif: 0, lastDea: 0, lastHist: 0,
    };
  }
  const close = bars.map((b) => b.close);
  const { dif, dea, hist } = macdSeries(close);
  const phases = makePhases(bars, dif, dea);
  const latest = latestDivergence(phases);
  const n = bars.length;
  let state = '无当前信号';
  let signalKind = 'none';
  let detail = '';
  let recent = '';
  if (latest) {
    const p = latest.phase;
    const top = latest.sign > 0;
    const word = top ? '顶部' : '底部';
    signalKind = top ? 'top' : 'bottom';
    if (p.alive) {
      const turned = top
        ? twoSignificantTrunc(dif[n - 1]) < twoSignificantTrunc(p.difExtreme)
        : twoSignificantTrunc(dif[n - 1]) > twoSignificantTrunc(p.difExtreme);
      state = turned ? `${word}结构形成（75%）` : `${word}钝化`;
      detail = `${latest.kind}背离：本轮${top ? '最高收盘' : '最低收盘'} ${fmtP(p.priceExtreme)} ${top ? '>' : '<'} 前轮 ${fmtP(latest.prevPriceExtreme)}，DIF ${top ? '峰' : '谷'} ${fmtD(p.difExtreme)} ${top ? '<' : '>'} 前轮 ${fmtD(latest.prevDifExtreme)}；当前DIF ${fmtD(dif[n - 1])}，两位有效数字比较为${turned ? '已转向' : '尚未转向'}。`;
    } else {
      const confirmIndex = p.end + 1;
      const confirmAge = n - 1 - confirmIndex;
      const confirmDate = bars[confirmIndex]?.date ?? base.lastDate;
      recent = `最近：${word}结构确认（100%），${confirmAge}根前（${shortDate(confirmDate)}）；${latest.kind}背离。`;
      if (confirmAge <= CONFIRM_RECENT_BARS) {
        state = `${word}结构确认（100%）`;
        detail = `${latest.kind}背离后DIF${top ? '下穿' : '上穿'}DEA，确认于${shortDate(confirmDate)}（${confirmAge}根前）。`;
      }
    }
  }
  if (latest && latest.phase.alive && !recent) {
    recent = `当前：${state}；本轮DIF极值日 ${shortDate(bars[latest.phase.difExtremeIndex].date)}，${latest.kind}背离。`;
  }
  if (!latest) recent = '样本内未发现符合规则的顶部/底部背离。';
  if (!detail && state === '无当前信号') detail = '最新同色MACD段未形成有效背离，或最近确认已超过5根观察窗。';
  return {
    ...base, state, signalKind, detail, recent, lastDif: dif[n - 1], lastDea: dea[n - 1], lastHist: hist[n - 1],
  };
}

export function summarizeMacd(results) {
  const active = results.filter((r) => !['无当前信号', '数据不足', '读取失败'].includes(r.state));
  if (!active.length) return '六周期当前均无本轮钝化/结构形成；最近事件见各周期。';
  return `有当前结构信号的周期：${active.map((r) => `${r.timeframe} ${r.state}`).join('、')}。`;
}

export function aggregateIntraday(bars, group) {
  if (group <= 1) return bars.slice();
  const byDay = new Map();
  for (const bar of bars) {
    const day = String(bar.date).slice(0, 10);
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push(bar);
  }
  const result = [];
  for (const arr of byDay.values()) {
    for (let start = 0; start < arr.length; start += group) {
      const chunk = arr.slice(start, start + group);
      result.push({
        date: chunk[chunk.length - 1].date,
        open: chunk[0].open,
        high: Math.max(...chunk.map((b) => b.high)),
        low: Math.min(...chunk.map((b) => b.low)),
        close: chunk[chunk.length - 1].close,
        volume: chunk.reduce((s, b) => s + (b.volume ?? 0), 0),
      });
    }
  }
  return result;
}
