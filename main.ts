// sol-dec27-sprint: deterministic momentum rotation on hourly bars.
// AI-assisted build, disclosed in README. Paper trading only.
//
// Idea: every few hours rank the universe by a blend of short and
// medium momentum, hold the strongest names that are also above
// their slow average, size each position under the weight cap,
// and cut any holding that falls far enough from its entry cost.
// Everything is a pure function of the bars seen so far, so two
// runs over the same window produce byte-identical order logs.

type U64 = string;

interface HelloSymbol {
  symbol: string;
  mint: string;
  price_scale: number;
  qty_scale: number;
}

interface Hello {
  type: 'hello';
  symbols: HelloSymbol[];
  capital: { quote: string; quote_scale: number; quote_units: U64 };
  caps: { max_open_positions: number; max_orders_per_bar: number; max_weight_bps: number };
  fees: { fee_bps: number; slippage_bps: number; min_notional_quote_units: U64 };
  warmup_bars?: number;
}

interface Bar {
  symbol: string;
  t: number;
  o: U64;
  h: U64;
  l: U64;
  c: U64;
}

interface Position {
  symbol: string;
  qty: U64;
  cost_quote_units: U64;
}

interface Account {
  cash_quote_units: U64;
  positions: Position[];
  equity_quote_units: U64;
}

interface Batch {
  type: 'batch';
  seq: number;
  t: number;
  bars: Bar[];
  account: Account;
}

type Order =
  | { side: 'buy'; client_id: string; symbol: string; notional_quote_units: U64; max_slippage_bps: number }
  | { side: 'sell'; client_id: string; symbol: string; qty: U64; max_slippage_bps: number };

// ---- strategy parameters (tuned by reasoning, not by fitting) ----
const FAST = 6; // hours in the fast average
const SLOW = 24; // hours in the slow average
const MOM_SHORT = 8; // short momentum lookback, hours
const MOM_LONG = 32; // long momentum lookback, hours
const REBALANCE_EVERY = 4; // hours between rotation checks
const MAX_NAMES = 4; // most positions held at once
const TARGET_WEIGHT = 0.22; // equity fraction per name, under the 25% cap
const STOP_LOSS = 0.045; // exit a holding down this much from cost
const TRAIL_ARM = 0.06; // trailing stop arms after this gain
const TRAIL_GIVEBACK = 0.035; // exit if price falls this far off its peak
const MIN_SCORE = 0.0035; // weakest blended momentum worth buying (lowered after synthetic run: 33 orders, room to trade a little more)
const SLIPPAGE_BPS = 60; // tolerance handed to the harness per order

interface Series {
  closes: number[]; // scaled closes as floats, oldest first
  peakSinceEntry: number;
}

const series = new Map<string, Series>();
const meta = new Map<string, HelloSymbol>();
let hello: Hello | null = null;
let orderCounter = 0;
let barsSeen = 0;

function nextId(): string {
  orderCounter += 1;
  return 'o' + orderCounter.toString(36);
}

function scaledClose(bar: Bar): number {
  const info = meta.get(bar.symbol);
  const scale = info ? info.price_scale : 6;
  return Number(BigInt(bar.c)) / 10 ** scale;
}

function average(values: number[], window: number): number | null {
  if (values.length < window) return null;
  let sum = 0;
  for (let i = values.length - window; i < values.length; i += 1) {
    sum += values[i];
  }
  return sum / window;
}

function momentum(values: number[], lookback: number): number | null {
  if (values.length <= lookback) return null;
  const then = values[values.length - 1 - lookback];
  const now = values[values.length - 1];
  if (then <= 0) return null;
  return now / then - 1;
}

function volatility(values: number[], window: number): number {
  if (values.length < window + 1) return 0.02;
  const rets: number[] = [];
  for (let i = values.length - window; i < values.length; i += 1) {
    if (values[i - 1] > 0) rets.push(values[i] / values[i - 1] - 1);
  }
  if (rets.length === 0) return 0.02;
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance = rets.reduce((a, b) => a + (b - mean) * (b - mean), 0) / rets.length;
  return Math.sqrt(variance);
}

interface Scored {
  symbol: string;
  score: number;
  price: number;
}

function scoreSymbol(symbol: string): Scored | null {
  const s = series.get(symbol);
  if (!s || s.closes.length < SLOW + 2) return null;
  const price = s.closes[s.closes.length - 1];
  const fast = average(s.closes, FAST);
  const slow = average(s.closes, SLOW);
  const mShort = momentum(s.closes, MOM_SHORT);
  const mLong = momentum(s.closes, MOM_LONG);
  if (fast === null || slow === null || mShort === null || mLong === null) return null;
  if (price < slow) return null; // never buy under the slow average
  const trend = fast / slow - 1;
  const vol = Math.max(volatility(s.closes, 24), 0.004);
  const raw = 0.45 * mShort + 0.35 * mLong + 0.2 * trend;
  return { symbol, score: raw / (1 + 6 * vol), price };
}

function positionValue(pos: Position, price: number): number {
  const info = meta.get(pos.symbol);
  if (!info || !hello) return 0;
  const qty = Number(BigInt(pos.qty)) / 10 ** info.qty_scale;
  return qty * price;
}

function decide(batch: Batch): Order[] {
  if (!hello) return [];
  const orders: Order[] = [];
  const equity = Number(BigInt(batch.account.equity_quote_units));
  const cash = Number(BigInt(batch.account.cash_quote_units));
  const held = new Map<string, Position>();
  for (const p of batch.account.positions) held.set(p.symbol, p);

  // 1. Risk exits first: hard stop and trailing stop, checked hourly.
  const exiting = new Set<string>();
  for (const pos of batch.account.positions) {
    const s = series.get(pos.symbol);
    if (!s || s.closes.length === 0) continue;
    const price = s.closes[s.closes.length - 1];
    if (price > s.peakSinceEntry) s.peakSinceEntry = price;
    const value = positionValue(pos, price) * 10 ** hello.capital.quote_scale;
    const cost = Number(BigInt(pos.cost_quote_units));
    if (cost <= 0) continue;
    const pnl = value / cost - 1;
    const offPeak = s.peakSinceEntry > 0 ? price / s.peakSinceEntry - 1 : 0;
    const hardStop = pnl <= -STOP_LOSS;
    const trailing = pnl >= TRAIL_ARM && offPeak <= -TRAIL_GIVEBACK;
    if (hardStop || trailing) {
      exiting.add(pos.symbol);
      orders.push({
        side: 'sell',
        client_id: nextId(),
        symbol: pos.symbol,
        qty: pos.qty,
        max_slippage_bps: SLIPPAGE_BPS,
      });
    }
  }

  // 2. Rotation only on the rebalance clock, to keep fees down.
  if (barsSeen % REBALANCE_EVERY !== 0) return orders;

  const ranked: Scored[] = [];
  for (const symbol of meta.keys()) {
    const scored = scoreSymbol(symbol);
    if (scored && scored.score > MIN_SCORE) ranked.push(scored);
  }
  ranked.sort((a, b) => b.score - a.score || (a.symbol < b.symbol ? -1 : 1));
  const wanted = new Set(ranked.slice(0, MAX_NAMES).map((r) => r.symbol));

  // Sell holdings that fell out of the wanted set.
  for (const pos of batch.account.positions) {
    if (exiting.has(pos.symbol)) continue;
    if (!wanted.has(pos.symbol)) {
      exiting.add(pos.symbol);
      orders.push({
        side: 'sell',
        client_id: nextId(),
        symbol: pos.symbol,
        qty: pos.qty,
        max_slippage_bps: SLIPPAGE_BPS,
      });
    }
  }

  // Buy wanted names we do not hold yet, sized under the weight cap.
  const capWeight = Math.min(TARGET_WEIGHT, hello.caps.max_weight_bps / 10000 - 0.02);
  let spendable = cash * 0.98;
  const minNotional = Number(BigInt(hello.fees.min_notional_quote_units));
  for (const pick of ranked.slice(0, MAX_NAMES)) {
    if (held.has(pick.symbol) && !exiting.has(pick.symbol)) continue;
    if (orders.length >= hello.caps.max_orders_per_bar) break;
    const notional = Math.floor(Math.min(equity * capWeight, spendable));
    if (notional < minNotional * 4) continue;
    spendable -= notional;
    const s = series.get(pick.symbol);
    if (s) s.peakSinceEntry = pick.price;
    orders.push({
      side: 'buy',
      client_id: nextId(),
      symbol: pick.symbol,
      notional_quote_units: String(notional),
      max_slippage_bps: SLIPPAGE_BPS,
    });
  }
  return orders.slice(0, hello.caps.max_orders_per_bar);
}

function handleLine(line: string): void {
  const trimmed = line.trim();
  if (!trimmed) return;
  const msg = JSON.parse(trimmed) as Hello | Batch | { type: string };
  if (msg.type === 'hello') {
    hello = msg as Hello;
    for (const s of hello.symbols) {
      meta.set(s.symbol, s);
      series.set(s.symbol, { closes: [], peakSinceEntry: 0 });
    }
    return;
  }
  if (msg.type === 'batch') {
    const batch = msg as Batch;
    for (const bar of batch.bars) {
      let s = series.get(bar.symbol);
      if (!s) {
        s = { closes: [], peakSinceEntry: 0 };
        series.set(bar.symbol, s);
      }
      s.closes.push(scaledClose(bar));
      if (s.closes.length > 400) s.closes.splice(0, s.closes.length - 400);
    }
    barsSeen += 1;
    const warming = hello !== null && hello.warmup_bars !== undefined && batch.seq < hello.warmup_bars;
    const orders = warming ? [] : decide(batch);
    process.stdout.write(JSON.stringify({ type: 'reply', seq: batch.seq, orders }) + '\n');
  }
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk: string) => {
  buffer += chunk;
  let idx = buffer.indexOf('\n');
  while (idx >= 0) {
    handleLine(buffer.slice(0, idx));
    buffer = buffer.slice(idx + 1);
    idx = buffer.indexOf('\n');
  }
});
process.stdin.on('end', () => {
  if (buffer.trim()) handleLine(buffer);
});
