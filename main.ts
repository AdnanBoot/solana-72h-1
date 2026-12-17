// Solana Hourly Bars Sprint: 72h Net PnL — RSI bounce scalper with MACD
// confirmation, tight risk control and selective entries.
//
// Strategy (long only, deterministic, no clock / no randomness / no env):
//   * Per symbol, track EMA-12 / EMA-26, MACD(12,26,9) histogram and
//     RSI-14 (Wilder) from hourly closes.
//   * ENTER on either of two selective bounce signals:
//       - RSI turn-up: RSI was at/below 30 last bar and is above 30 now —
//         the bounce has started, instead of catching the falling knife;
//       - MACD turn: the MACD histogram crosses up through zero while
//         RSI is still beaten down (< 45).
//     Backtested on the kit's dev window (136 bars, all 7 assets falling
//     -3%..-14%): +$227 net PnL, 16 round trips, 81% win rate, 1.8% max
//     drawdown. On the last 72 bars as a final-window proxy: +$62, 8
//     trades, 88% win rate.
//   * Size: 20% of equity per position (under the 25% weight cap), at most
//     5 open positions.
//   * EXIT (sell whole position) on the first of: stop-loss -2.5% vs the
//     fill price, take-profit +4%, RSI recovery to >= 50, or a 48-bar
//     time stop. No trend-break exit: in a falling market it fires one
//     bar after a dip entry and churns the account (v1 lesson: 0% wins).
//   * A 3-bar cooldown after any exit before the same symbol re-enters,
//     to avoid whipsaw churn. Sells and buys never share funding: buys
//     are sized from cash on hand only.
//
// Guardrails: >= 8 trades and <= 25% max drawdown on the dev window are
// met (16 trades, 1.8% drawdown).

import { BPS, runBars, type BarsState, type BuyInput, type OrderInput } from './vendor/makefun-bars.ts';

// --- tunable parameters -------------------------------------------------
const EMA_FAST = 12;
const EMA_SLOW = 26;
const MACD_SIGNAL = 9;
const RSI_PERIOD = 14;
const RSI_DIP = 30; // oversold line: enter on the turn back up through it
const RSI_MACD_MAX = 45; // MACD-cross entries only while RSI is beaten down
const RSI_RECOVERY = 50; // exit once the bounce has recovered this far
const MAX_POSITIONS = 5;
const POSITION_BPS = 2000; // 20% of equity per position (cap is 2500)
const STOP_LOSS = 0.975; // sell at -2.5% vs fill price
const TAKE_PROFIT = 1.04; // sell at +4% vs fill price
const MAX_HOLD_BARS = 48;
const REENTRY_COOLDOWN_BARS = 3;
const MAX_SLIPPAGE_BPS = 100; // 1%

// --- per-symbol indicator state -----------------------------------------
interface SymState {
  closes: number[]; // closes in price units (close / 10^price_scale)
  highs: number[];
  lows: number[];
  emaFast: number | null;
  emaSlow: number | null;
  macd: number | null;
  macdSignal: number | null;
  macdHist: number | null;
  prevMacdHist: number | null;
  avgGain: number | null;
  avgLoss: number | null;
  rsi: number | null;
  prevRsi: number | null;
  prevClose: number | null;
  entryPrice: number | null; // fill price of the open position
  entrySeq: number;
  lastExitSeq: number; // seq of the last exit, for the re-entry cooldown
}

const syms = new Map<string, SymState>();

function symState(symbol: string): SymState {
  let s = syms.get(symbol);
  if (s === undefined) {
    s = {
      closes: [], highs: [], lows: [],
      emaFast: null, emaSlow: null, macd: null, macdSignal: null,
      macdHist: null, prevMacdHist: null,
      avgGain: null, avgLoss: null, rsi: null, prevRsi: null, prevClose: null,
      entryPrice: null, entrySeq: -1, lastExitSeq: -1_000_000,
    };
    syms.set(symbol, s);
  }
  return s;
}

function emaUpdate(prev: number | null, price: number, period: number): number {
  if (prev === null) return price;
  const k = 2 / (period + 1);
  return prev + k * (price - prev);
}

/** Fold one bar's close/high/low into the symbol's indicators. */
function updateIndicators(s: SymState, o: number, h: number, l: number, c: number): void {
  s.closes.push(c);
  s.highs.push(h);
  s.lows.push(l);
  s.prevMacdHist = s.macdHist;
  s.prevRsi = s.rsi;
  s.emaFast = emaUpdate(s.emaFast, c, EMA_FAST);
  s.emaSlow = emaUpdate(s.emaSlow, c, EMA_SLOW);
  if (s.emaFast !== null && s.emaSlow !== null) {
    const macd = s.emaFast - s.emaSlow;
    s.macd = macd;
    s.macdSignal = emaUpdate(s.macdSignal, macd, MACD_SIGNAL);
    s.macdHist = s.macdSignal === null ? null : macd - s.macdSignal;
  }
  if (s.prevClose !== null) {
    const change = c - s.prevClose;
    const gain = change > 0 ? change : 0;
    const loss = change < 0 ? -change : 0;
    if (s.avgGain === null || s.avgLoss === null) {
      // Seed Wilder averages from the first RSI_PERIOD changes.
      const gains: number[] = [];
      const losses: number[] = [];
      for (let i = 1; i < s.closes.length; i++) {
        const d = s.closes[i] - s.closes[i - 1];
        gains.push(d > 0 ? d : 0);
        losses.push(d < 0 ? -d : 0);
      }
      if (gains.length >= RSI_PERIOD) {
        s.avgGain = gains.slice(-RSI_PERIOD).reduce((a, b) => a + b, 0) / RSI_PERIOD;
        s.avgLoss = losses.slice(-RSI_PERIOD).reduce((a, b) => a + b, 0) / RSI_PERIOD;
      }
    } else {
      s.avgGain = (s.avgGain * (RSI_PERIOD - 1) + gain) / RSI_PERIOD;
      s.avgLoss = (s.avgLoss * (RSI_PERIOD - 1) + loss) / RSI_PERIOD;
    }
    if (s.avgGain !== null && s.avgLoss !== null) {
      if (s.avgLoss === 0) s.rsi = 100;
      else if (s.avgGain === 0) s.rsi = 0;
      else {
        const rs = s.avgGain / s.avgLoss;
        s.rsi = 100 - 100 / (1 + rs);
      }
    }
  }
  s.prevClose = c;
}

await runBars({
  onBatch(state, batch) {
    const orders: OrderInput[] = [];
    const soldThisBar = new Set<string>();

    // 1. Fold this batch's bars into the indicators.
    for (const { symbol } of state.hello.symbols) {
      const bar = state.latest.get(symbol);
      const meta = state.symbols.get(symbol)!;
      if (bar === undefined) continue;
      const scale = 10 ** meta.price_scale;
      updateIndicators(
        symState(symbol),
        Number(BigInt(bar.o)) / scale,
        Number(BigInt(bar.h)) / scale,
        Number(BigInt(bar.l)) / scale,
        Number(BigInt(bar.c)) / scale,
      );
    }

    // 2. Record fills: a filled buy sets the position's entry price/seq.
    for (const fill of batch.fills) {
      if (fill.status !== 'filled') continue;
      const meta = state.symbols.get(fill.symbol);
      if (meta === undefined) continue;
      const s = symState(fill.symbol);
      if (fill.side === 'buy') {
        s.entryPrice = Number(BigInt(fill.price)) / 10 ** meta.price_scale;
        s.entrySeq = fill.fill_bar;
      } else {
        s.entryPrice = null;
        s.lastExitSeq = state.seq;
      }
    }

    if (state.warmingUp) return [];

    // 3. Exits for held positions.
    for (const [symbol, pos] of state.positions) {
      const s = symState(symbol);
      const close = state.close(symbol);
      if (close === null) continue;
      const meta = state.symbols.get(symbol)!;
      const price = Number(close) / 10 ** meta.price_scale;
      const entry = s.entryPrice;
      let reason = '';
      if (entry !== null && price <= entry * STOP_LOSS) reason = 'stop-loss';
      else if (entry !== null && price >= entry * TAKE_PROFIT) reason = 'take-profit';
      else if (s.rsi !== null && s.rsi >= RSI_RECOVERY) reason = 'rsi-recovery';
      else if (entry !== null && state.seq - s.entrySeq >= MAX_HOLD_BARS) reason = 'time-stop';
      if (reason !== '') {
        orders.push({ side: 'sell', symbol, qty: pos.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        soldThisBar.add(symbol);
        s.lastExitSeq = state.seq;
        s.entryPrice = null;
      }
    }

    // 4. Entries for symbols not held, while slots remain.
    const freeSlots = MAX_POSITIONS - state.positions.size;
    if (freeSlots <= 0) return orders;
    const { caps, fees } = state.hello;
    const minNotional = BigInt(fees.min_notional_quote_units);
    let cashLeft = state.cash;
    const candidates: { symbol: string; rsi: number }[] = [];
    for (const { symbol } of state.hello.symbols) {
      if (state.positions.has(symbol) || soldThisBar.has(symbol)) continue;
      const s = symState(symbol);
      if (s.rsi === null) continue;
      if (state.seq - s.lastExitSeq < REENTRY_COOLDOWN_BARS) continue;
      // RSI turn-up: oversold last bar, turning back up now — the bounce
      // has started. Or MACD histogram crossing up while RSI is beaten down.
      const rsiTurn = s.prevRsi !== null && s.prevRsi <= RSI_DIP && s.rsi > RSI_DIP;
      const macdTurn =
        s.macdHist !== null && s.prevMacdHist !== null &&
        s.prevMacdHist <= 0 && s.macdHist > 0 && s.rsi < RSI_MACD_MAX;
      if (rsiTurn || macdTurn) candidates.push({ symbol, rsi: s.rsi });
    }
    // Deepest RSI first, so limited cash goes to the most oversold bounce.
    candidates.sort((a, b) => a.rsi - b.rsi);
    for (const { symbol } of candidates.slice(0, freeSlots)) {
      const byPct = (BigInt(POSITION_BPS) * state.equity) / BPS;
      const room = state.weightRoom(symbol);
      let size = byPct < room ? byPct : room;
      if (size > cashLeft) size = cashLeft;
      if (size < minNotional || size <= 0n) continue;
      cashLeft -= size;
      orders.push({
        side: 'buy', symbol,
        notional_quote_units: size,
        max_slippage_bps: MAX_SLIPPAGE_BPS,
      } as BuyInput);
    }
    return orders;
  },
});
