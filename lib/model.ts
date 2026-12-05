// radar-2, written for this entry: how a sealed DefiLlama snapshot becomes a ranked board.
//
// What the entry believes, in one paragraph. A protocol that has not issued a token yet is worth
// watching because a launch, if it ever comes, usually prices off the size of the business already
// running. So the entry values each pre-token protocol from the snapshot's own numbers: its locked
// value, how fast that value moved in the last week, how long the protocol has been running without
// a token, how many chains it spans, and which kind of protocol it is. The watchlist the house
// drew at fifty million dollars of TVL is the floor of the board, never its ceiling: the entry
// also sweeps up the strongest pre-token protocols below that floor, because a small protocol
// with no token is exactly the kind of thing a radar is for. Protocols that already trade are
// kept out of the ranking and shown on their own, at the market's price, not the model's.
//
// The arithmetic is fixed by the bounty spec and is deliberately boring: a base multiple on TVL,
// a clamped weekly-growth adjustment, a maturity curve that rises with age, a small bonus per
// extra chain, and a category adjustment for the kinds of protocol whose tokens have the most
// public comparisons. Nothing here looks at a name. The same function scores every row, and the
// dashboard recomputes each row from the same numbers so a reader can check the board.

/** One protocol exactly as the sealed snapshot records it: ten fields, no more. */
export interface ProtocolRecord {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The sealed snapshot document as a whole. */
export interface SnapshotDoc {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: ProtocolRecord[];
  watchlist: string[];
}

/**
 * The knobs of the scoring formula. The dashboard prints these so a reader can see the whole
 * model, and the sandbox the bounty ships can turn them; the board in this repo uses the values
 * below. The key names are the ones board.json and data.js carry.
 */
export interface Tuning {
  base_multiple: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  breadth_step: number;
  breadth_max_chains: number;
}

export const TUNING: Tuning = {
  base_multiple: 0.3,
  growth_weight: 0.6,
  growth_floor: -50,
  growth_cap: 150,
  maturity_floor: 0.55,
  maturity_range: 0.45,
  maturity_days: 1095,
  unknown_age_days: 365,
  breadth_step: 0.02,
  breadth_max_chains: 6,
};

/** The label the dashboard and the rules use for this scoring formula. */
export const MODEL_LABEL = 'radar-2';

/** The most below-floor protocols the early sweep may add to the board, strongest TVL first. */
export const EARLY_LIMIT = 200;

/** How many already-trading protocols the dashboard's live view lists, largest market cap first. */
export const LIVE_LIMIT = 24;

/** One board row, as board.json carries it. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: {
    base_multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    breadth_multiplier: number;
    category_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** One board row slimmed down for the dashboard's data.js; the page rebuilds the farm plan itself. */
export interface DashboardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  breadth_multiplier: number;
  category_multiplier: number;
}

/** One already-trading protocol for the dashboard's live view: the market's value, not a model's. */
export interface LiveEntry {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the dashboard needs to render, written out as data.js. */
export interface DashboardData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: Tuning;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: DashboardRow[];
  live: LiveEntry[];
}

/** The breakdown of one protocol's score: every multiplier, kept apart so the page can show them. */
export interface ScoreBreakdown {
  value: number;
  growthPct: number;
  growth: number;
  maturity: number;
  breadth: number;
  category: number;
  age: number | null;
}

/** Raised when a snapshot file is not one this model can score. */
export class SnapshotProblem extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotProblem';
  }
}

const MS_PER_DAY = 86_400_000;

/** Keep a number inside [lo, hi]. */
function clamp(value: number, lo: number, hi: number): number {
  return value < lo ? lo : value > hi ? hi : value;
}

/** A number when it really is one, otherwise the fallback. */
function asNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Whole days from a listing date to the snapshot date, never below zero; null when unknown or bad. */
export function daysSinceListing(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const snapshotDay = Date.parse(`${asOf}T00:00:00Z`);
  const listedDay = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(snapshotDay) || !Number.isFinite(listedDay)) return null;
  return Math.max(0, Math.floor((snapshotDay - listedDay) / MS_PER_DAY));
}

/**
 * The category adjustment. Dexs and Lending tokens have the deepest set of traded comparisons, so
 * they read a little higher; Yield next, then Derivatives and RWA. Everything else reads at par.
 * "Yield Aggregator" counts as Yield: it is the same business under a longer name.
 */
export function categoryBoost(category: string | null): number {
  const lowered = (category ?? '').toLowerCase();
  if (lowered === 'dexs' || lowered === 'lending') return 1.08;
  if (lowered === 'yield' || lowered === 'yield aggregator') return 1.06;
  if (lowered === 'derivatives' || lowered === 'rwa') return 1.04;
  return 1;
}

/**
 * Score one protocol. The pieces, in order:
 *
 *   growth    weekly TVL change, clamped to the tuning's floor and cap, null read as no change.
 *   growth x  1 + (growth / 100) x weight: a protocol growing 10% in a week reads 6% higher.
 *   maturity  0.55 at birth, rising to 1.00 after three years listed; an unknown listing date is
 *             read as one year old, the middle of the curve, rather than as a newborn or an elder.
 *   breadth   2% per chain beyond the first, up to six extra chains: reach is worth something,
 *             but the seventh chain adds nothing the sixth did not already prove.
 *   category  the adjustment above.
 *   value     TVL x base multiple x the four adjustments, rounded to whole dollars, at least $1.
 */
export function scoreOne(record: ProtocolRecord, asOf: string, knobs: Tuning): ScoreBreakdown {
  const age = daysSinceListing(asOf, record.listed_at);
  const growthPct = clamp(asNumber(record.change_7d, 0), knobs.growth_floor, knobs.growth_cap);
  const growth = 1 + (growthPct / 100) * knobs.growth_weight;
  const ageUsed = age ?? knobs.unknown_age_days;
  const maturity =
    knobs.maturity_floor +
    (Math.min(Math.max(ageUsed, 0), knobs.maturity_days) / knobs.maturity_days) * knobs.maturity_range;
  const extraChains = Math.min(Math.max(record.chains.length - 1, 0), knobs.breadth_max_chains);
  const breadth = 1 + knobs.breadth_step * extraChains;
  const category = categoryBoost(record.category);
  const value = Math.max(
    1,
    Math.round(record.tvl_usd * knobs.base_multiple * growth * maturity * breadth * category),
  );
  return { value, growthPct, growth, maturity, breadth, category, age };
}

/** Four-decimal rounding, for the multipliers board.json prints. */
function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

/** A protocol records no token anywhere: no market cap, no CoinGecko id, no ticker. */
export function hasNoToken(p: ProtocolRecord): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

// A name that ends in a version marker ("Foo V2", "Foo 2.0") is a pool of another protocol's
// release, not a protocol of its own, so the board leaves it out. The pattern is the one the
// input's own README states for the watchlist rule.
const VERSION_TAIL = new RegExp('\\s(V\\d+(\\.\\d+)?|v\\d+(\\.\\d+)?|\\d+\\.\\d+)$');

/** Whether a protocol may be ranked at all: pre-token, not an exchange, not a versioned pool. */
export function canRank(p: ProtocolRecord): boolean {
  return hasNoToken(p) && p.category !== 'CEX' && !VERSION_TAIL.test(p.name);
}

/** Index the snapshot's protocols by slug for the watchlist lookup. */
function indexBySlug(protocols: ProtocolRecord[]): Map<string, ProtocolRecord> {
  const index = new Map<string, ProtocolRecord>();
  for (const p of protocols) index.set(p.slug, p);
  return index;
}

/** Largest first by TVL, slug ascending to break ties deterministically. */
function byTvlDesc(a: ProtocolRecord, b: ProtocolRecord): number {
  if (b.tvl_usd !== a.tvl_usd) return b.tvl_usd - a.tvl_usd;
  return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
}

/**
 * Pick the board's protocols, then score and rank them.
 *
 * First every watchlist slug the snapshot carries: the floor is a promise, and a watchlist row is
 * never dropped for a below-floor one. Then the early sweep: rankable pre-token protocols below
 * the floor, strongest TVL first, up to EARLY_LIMIT. Then score what was picked and order it by
 * implied value, strongest first, slug ascending where two values tie.
 */
export function pickBoard(snapshot: SnapshotDoc, knobs: Tuning = TUNING): BoardRow[] {
  const index = indexBySlug(snapshot.protocols);
  const picked = new Map<string, ProtocolRecord>();
  for (const slug of snapshot.watchlist) {
    const found = index.get(slug);
    if (found !== undefined) picked.set(slug, found);
  }
  const early = snapshot.protocols
    .filter((p) => !picked.has(p.slug) && canRank(p) && p.tvl_usd < snapshot.floor_usd)
    .sort(byTvlDesc)
    .slice(0, EARLY_LIMIT);
  for (const p of early) picked.set(p.slug, p);

  const scored = [...picked.values()].map((p) => ({ record: p, score: scoreOne(p, snapshot.as_of, knobs) }));
  scored.sort((a, b) => {
    if (b.score.value !== a.score.value) return b.score.value - a.score.value;
    return a.record.slug < b.record.slug ? -1 : a.record.slug > b.record.slug ? 1 : 0;
  });
  return scored.map((entry, i) => {
    const p = entry.record;
    const s = entry.score;
    return {
      rank: i + 1,
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      mcap_usd: p.mcap_usd,
      listed_at: p.listed_at,
      gecko_id: p.gecko_id,
      symbol: p.symbol,
      token_status: 'pre-token',
      age_days: s.age,
      implied_value_usd: s.value,
      model: {
        base_multiple: knobs.base_multiple,
        growth_pct: s.growthPct,
        growth_multiplier: round4(s.growth),
        maturity_multiplier: round4(s.maturity),
        breadth_multiplier: round4(s.breadth),
        category_multiplier: round4(s.category),
        age_days: s.age,
      },
      farm_steps: planFor(p, s.age),
    };
  });
}

/** The first chain a protocol lists, or a plain phrase when it lists none. */
function firstChain(p: ProtocolRecord): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/**
 * How much money one farm position takes, read off the protocol's own size: the bigger the pool,
 * the bigger the position a reader can place without moving anything, and the less the gas matters.
 */
function stakeSize(p: ProtocolRecord): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/**
 * How long to leave the position in place. A young protocol needs a longer window before its
 * activity shows up in more than one snapshot; an established one is already being counted.
 */
function holdLength(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/**
 * The one action the plan centres on, chosen from the protocol's category. The wording is the
 * entry's own; the choice is mechanical, from the category string, and no protocol is named.
 */
function coreAction(p: ProtocolRecord, stake: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) {
    return `Lend $${stake} of USDC into ${name} on ${chain} and leave the supply in place.`;
  }
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) {
    return `Add $${stake} of liquidity to ${name}'s deepest pool on ${chain} and leave it there.`;
  }
  if (c.includes('bridge')) {
    return `Move $${stake} of USDC onto ${chain} using ${name}, then put the bridged funds to work inside its app.`;
  }
  if (c.includes('staking') || c.includes('restak')) {
    return `Stake $${stake} of the chain's native staking asset through ${name} and hold on to the receipt.`;
  }
  if (c.includes('perpetual') || c.includes('derivative')) {
    return `Post $${stake} of USDC as margin on ${name} and open a single small hedged trade.`;
  }
  if (c.includes('prediction')) {
    return `Back one market on ${name} with $${stake} and keep the position open.`;
  }
  if (c.includes('curator') || c.includes('allocator')) {
    return `Put $${stake} into a ${name} vault on ${chain} and hold the vault shares.`;
  }
  if (c.includes('stable')) {
    return `Mint or lock $${stake} of the stable asset through ${name} on ${chain}.`;
  }
  if (c.includes('rwa')) {
    return `Mint $${stake} of the protocol's yield-bearing asset on ${chain} and hold it.`;
  }
  if (c.includes('insurance')) {
    return `Buy $${stake} of cover from ${name} on ${chain} and keep the policy active.`;
  }
  return `Place $${stake} of USDC into ${name} on ${chain} and leave the position running.`;
}

/**
 * One farm step as a single line: the action, what it costs, how long it takes. The gate wants
 * each line between 20 and 600 characters, so a line that runs long is cut and one that runs
 * short gets a tail.
 */
function planLine(action: string, cost: string, time: string): string {
  let line = `${action} Cost: ${cost}. Time: ${time}.`;
  if (line.length > 600) line = `${line.slice(0, 596)}...`;
  if (line.length < 20) line = `${line} Check the protocol's own page before you move anything.`;
  return line;
}

/**
 * Seven steps for farming one protocol, built only from its own record: its category picks the
 * action, its chains pick where the action repeats, its TVL picks the size, its age picks the
 * hold. Nothing is promised: every plan ends by saying the protocol has issued no token.
 */
export function planFor(p: ProtocolRecord, age: number | null): string[] {
  const chain = firstChain(p);
  const secondChain = p.chains.length > 1 ? p.chains[1]! : null;
  const stake = stakeSize(p);
  const hold = holdLength(age);
  const gas = stake >= 150 ? 8 : 4;
  return [
    planLine(
      'Open a brand-new wallet for this farm only, fund it with just what you plan to use, and store its recovery phrase somewhere offline.',
      'less than $3 in gas for the first transfer',
      '5 minutes',
    ),
    planLine(
      coreAction(p, stake, chain),
      `$${stake} of capital and about $${gas} of gas`,
      '15 minutes to set up',
    ),
    planLine(
      secondChain === null
        ? 'Do the same thing once more a week later, with a smaller amount, so the wallet shows repeated use.'
        : `Do the same thing on ${secondChain} as well, so the wallet shows activity on more than one chain.`,
      'about $2 of gas',
      '10 minutes',
    ),
    planLine(
      'Do one qualifying action each week: a deposit, a borrow, a swap or a vote.',
      'about $2 of gas a week',
      '10 minutes a week',
    ),
    planLine(
      `Leave the position in place for at least ${hold} days, so the activity lands in more than one snapshot.`,
      `the $${stake} stays in the position`,
      `${hold} days`,
    ),
    planLine(
      'Before withdrawing, open the protocol\u2019s own points or rewards page and claim only through a link it publishes itself.',
      'nothing to check, and never pay to claim',
      '10 minutes',
    ),
    planLine(
      `Treat this as a farm, not a promise: ${p.name} has issued no token, so only risk money you can afford to lose, and check the contract risk first.`,
      'nothing but the log',
      '5 minutes',
    ),
  ];
}

/**
 * The live-token set: protocols that already trade, exchanges aside, largest market cap first,
 * TVL breaking ties. Their market cap is a fact, so they are shown, not scored.
 */
export function liveSet(snapshot: SnapshotDoc): LiveEntry[] {
  return snapshot.protocols
    .filter((p) => !hasNoToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_LIMIT)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** A board row's slim form for data.js. */
export function slimRow(row: BoardRow): DashboardRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    breadth_multiplier: row.model.breadth_multiplier,
    category_multiplier: row.model.category_multiplier,
  };
}

/** Score the snapshot end to end: the board for board.json and the dataset for data.js. */
export function buildAll(snapshot: SnapshotDoc, knobs: Tuning = TUNING): { board: BoardRow[]; dashboard: DashboardData } {
  const board = pickBoard(snapshot, knobs);
  const live = liveSet(snapshot);
  const early = board.filter((row) => !snapshot.watchlist.includes(row.slug)).length;
  const dashboard: DashboardData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model: knobs,
    model_version: MODEL_LABEL,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    rows: board.map(slimRow),
    live,
  };
  return { board, dashboard };
}

/** Read a snapshot file's text, and refuse it unless it is shaped like the sealed input. */
export function readSnapshot(text: string): SnapshotDoc {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new SnapshotProblem('the snapshot file is not valid JSON');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new SnapshotProblem('the snapshot file is not a JSON object');
  }
  const doc = parsed as Record<string, unknown>;
  if (typeof doc.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(doc.as_of)) {
    throw new SnapshotProblem('the snapshot carries no as_of date in YYYY-MM-DD form');
  }
  if (typeof doc.source !== 'string') throw new SnapshotProblem('the snapshot carries no source string');
  if (typeof doc.floor_usd !== 'number' || !Number.isSafeInteger(doc.floor_usd) || doc.floor_usd <= 0) {
    throw new SnapshotProblem('the snapshot carries no positive whole-dollar floor_usd');
  }
  if (!Array.isArray(doc.protocols)) throw new SnapshotProblem('the snapshot carries no protocols array');
  if (!Array.isArray(doc.watchlist) || doc.watchlist.some((s) => typeof s !== 'string')) {
    throw new SnapshotProblem('the snapshot carries no watchlist of slug strings');
  }
  const protocols = doc.protocols.map((entry, i) => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw new SnapshotProblem(`protocol ${i} in the snapshot is not an object`);
    }
    const p = entry as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotProblem(`protocol ${i} in the snapshot has no usable slug, name or TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: doc.as_of,
    source: doc.source,
    floor_usd: doc.floor_usd,
    protocols,
    watchlist: doc.watchlist as string[],
  };
}

/**
 * Why a board is not one the gate will accept, or null when it is sound: every watchlist slug
 * present, ranks running 1..n with no gaps, implied values never rising down the board, more
 * than one distinct value on the board, and every row carrying a usable farm plan.
 */
export function checkBoard(board: BoardRow[], snapshot: SnapshotDoc): string | null {
  const present = new Set(board.map((row) => row.slug));
  const absent = snapshot.watchlist.filter((slug) => !present.has(slug));
  if (absent.length > 0) {
    return `the board is missing ${absent.length} watchlist slug${absent.length === 1 ? '' : 's'}: ${absent.slice(0, 5).join(', ')}`;
  }
  const ranks = board.map((row) => row.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) {
    if (ranks[i] !== i + 1) return `rank ${i + 1} came out as ${ranks[i]}`;
  }
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) {
      return `row ${i + 1} is valued above row ${i}, so the board is not sorted`;
    }
  }
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows carry the same implied value $${board[0]!.implied_value_usd}: that is not a ranking`;
  }
  for (const row of board) {
    if (!Number.isSafeInteger(row.implied_value_usd) || row.implied_value_usd <= 0) {
      return `${row.slug} carries an implied value of ${row.implied_value_usd}`;
    }
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `${row.slug} carries ${row.farm_steps.length} farm steps`;
    }
    for (const step of row.farm_steps) {
      if (step.length < 20 || step.length > 600) return `${row.slug} has a farm step of ${step.length} characters`;
    }
  }
  return null;
}

/** The dashboard's dataset as one script: no fetch, no network, the page just reads window.RADAR. */
export function renderData(dashboard: DashboardData): string {
  return `window.RADAR=${JSON.stringify(dashboard)};\n`;
}
