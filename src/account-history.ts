import type {
  PortfolioEntry,
  PortfolioPeriod,
  RestClient,
  UserFill,
  UserFunding,
  UserNonFundingLedgerUpdate,
} from '@siebly/hyperliquid-api';
import { getAddress, isAddress, type Address } from 'viem';
import { getPublicRestClient, resolveCoin } from './assets.js';

export type AccountHistoryKind = 'fill' | 'funding' | 'ledger';

export interface AccountHistoryOptions {
  /** Public wallet, subaccount, vault or approved API wallet address. */
  address: Address;
  /** Inclusive Unix timestamp in milliseconds. Defaults to seven days before endTime. */
  startTime?: number;
  /** Inclusive Unix timestamp in milliseconds. Defaults to the current time. */
  endTime?: number;
  /** Event types to include. Defaults to fills, funding payments and ledger updates. */
  include?: readonly AccountHistoryKind[];
  /** Optional markets to include. Excludes ledger updates, which are not tied to one market. */
  coins?: readonly string[];
  /** Maximum requests for each event type. Defaults to 100. */
  maxPages?: number;
  /** Resolve an approved API wallet to its master account. Defaults to true. */
  resolveApiWallet?: boolean;
  testnet?: boolean;
  client?: RestClient;
  signal?: AbortSignal;
}

export type HyperliquidAccountEvent =
  | { kind: 'fill'; time: number; data: UserFill }
  | { kind: 'funding'; time: number; data: UserFunding }
  | { kind: 'ledger'; time: number; data: UserNonFundingLedgerUpdate };

export interface AccountMarketHistorySummary {
  coin: string;
  fills: number;
  buyVolume: number;
  sellVolume: number;
  closedPnl: number;
  fundingPayments: number;
}

export interface HyperliquidAccountHistory {
  requestedAddress: Address;
  address: Address;
  startTime: number;
  endTime: number;
  events: HyperliquidAccountEvent[];
  markets: AccountMarketHistorySummary[];
  counts: Record<AccountHistoryKind, number>;
}

export interface PortfolioHistoryOptions {
  address: Address;
  /** Defaults to week. */
  period?: PortfolioPeriod;
  resolveApiWallet?: boolean;
  testnet?: boolean;
  client?: RestClient;
  signal?: AbortSignal;
}

export interface HyperliquidPortfolioHistory {
  requestedAddress: Address;
  address: Address;
  period: PortfolioPeriod;
  accountValue: Array<{ time: number; value: number }>;
  pnl: Array<{ time: number; value: number }>;
  volume: number;
  /** Difference between the last and first reported PnL samples, or null if none exist. */
  pnlChange: number | null;
  /** Largest fall from a preceding peak in the reported PnL series, as an absolute amount. */
  maxPnlDrawdown: number | null;
}

const periods: readonly PortfolioPeriod[] = [
  'day', 'week', 'month', 'allTime', 'perpDay', 'perpWeek', 'perpMonth', 'perpAllTime',
];

function validateAddress(address: Address): Address {
  if (typeof address !== 'string' || !isAddress(address)) {
    throw new Error(`Invalid EVM address: ${address}`);
  }
  return getAddress(address);
}

function numeric(value: string, field: string): number {
  const n = Number(value);
  if (typeof value !== 'string' || value.trim() === '' || !Number.isFinite(n)) {
    throw new Error(`Hyperliquid returned an invalid ${field}`);
  }
  return n;
}

async function resolveAccount(
  client: RestClient,
  address: Address,
  resolve: boolean,
  signal?: AbortSignal,
): Promise<Address> {
  signal?.throwIfAborted();
  if (!resolve) return address;
  const role = await client.getUserRole({ user: address });
  signal?.throwIfAborted();
  if (role.role === 'agent') return validateAddress(role.data.user as Address);
  return address;
}

async function readPages<T extends { time: number }>(
  name: AccountHistoryKind,
  startTime: number,
  endTime: number,
  maxPages: number,
  fetchPage: (startTime: number, endTime: number) => Promise<T[]>,
  signal?: AbortSignal,
): Promise<T[]> {
  // Hyperliquid documents at least 500 elements per time-range response.
  const minimumCapacity = 500;
  const rows = new Map<string, T>();
  let cursor = startTime;
  const sorted = () => [...rows.values()].sort((a, b) => a.time - b.time);

  for (let pageNumber = 0; pageNumber < maxPages; pageNumber++) {
    signal?.throwIfAborted();
    const page = await fetchPage(cursor, endTime);
    signal?.throwIfAborted();
    if (!Array.isArray(page)) throw new Error(`Hyperliquid returned an invalid ${name} history`);

    const occurrences = new Map<string, number>();
    let newest = cursor;
    let added = 0;
    for (const row of page) {
      if (!row || !Number.isSafeInteger(row.time) || row.time < cursor || row.time > endTime) {
        throw new Error(`Hyperliquid returned an invalid or out-of-range timestamp in ${name} history`);
      }
      newest = Math.max(newest, row.time);
      // Preserve identical records within a page while removing overlap between pages.
      const identity = JSON.stringify(row);
      const occurrence = occurrences.get(identity) ?? 0;
      occurrences.set(identity, occurrence + 1);
      const key = `${occurrence}:${identity}`;
      if (!rows.has(key)) {
        rows.set(key, row);
        added++;
      }
    }

    if (page.length < minimumCapacity) return sorted();
    if (added === 0) {
      throw new Error(
        `Hyperliquid ${name} history pagination did not advance at timestamp ${cursor}; a full response may omit records sharing this timestamp`,
      );
    }
    // Start inclusively at the last timestamp because a response can split records within it.
    cursor = newest;
  }
  throw new Error(
    `Hyperliquid ${name} history reached maxPages (${maxPages}); increase maxPages or shorten the time range`,
  );
}

/**
 * Reads a public account's fills, funding payments and ledger updates into one
 * chronological timeline, with totals for each market.
 */
export async function getHyperliquidAccountHistory(
  options: AccountHistoryOptions,
): Promise<HyperliquidAccountHistory> {
  const requestedAddress = validateAddress(options.address);
  const endTime = options.endTime ?? Date.now();
  const startTime = options.startTime ?? endTime - 7 * 24 * 60 * 60 * 1000;
  if (
    !Number.isSafeInteger(startTime) ||
    !Number.isSafeInteger(endTime) ||
    startTime < 0 ||
    endTime < startTime ||
    endTime > 8_640_000_000_000_000
  ) {
    throw new Error('Account history requires valid millisecond timestamps with startTime <= endTime');
  }
  const maxPages = options.maxPages ?? 100;
  if (!Number.isSafeInteger(maxPages) || maxPages < 1) {
    throw new Error('maxPages must be a positive integer');
  }
  const include = new Set<AccountHistoryKind>(options.include ?? ['fill', 'funding', 'ledger']);
  if (include.size === 0) throw new Error('include must contain at least one account history event type');
  for (const kind of include) {
    if (kind !== 'fill' && kind !== 'funding' && kind !== 'ledger') {
      throw new Error(`Unknown account history event type: ${String(kind)}`);
    }
  }
  if (options.coins !== undefined) {
    if (options.coins.length === 0 || options.coins.some((coin) => typeof coin !== 'string' || !coin.trim())) {
      throw new Error('coins must contain at least one non-empty market symbol');
    }
    if (options.include !== undefined && include.has('ledger')) {
      throw new Error('Ledger updates cannot be filtered by market; omit coins or exclude ledger from include');
    }
    include.delete('ledger');
  }

  const client = options.client ?? getPublicRestClient(options.testnet ?? false);
  const signal = options.signal;
  const address = await resolveAccount(client, requestedAddress, options.resolveApiWallet ?? true, signal);
  const coins = options.coins
    ? new Set((await Promise.all(options.coins.map((coin) => resolveCoin(client, coin)))).map((a) => a.canonicalName))
    : undefined;
  signal?.throwIfAborted();

  // Stop sibling requests from paging further if one event type fails.
  const controller = new AbortController();
  const abort = () => controller.abort(signal?.reason);
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();
  const internal = controller.signal;
  let fills: UserFill[];
  let funding: UserFunding[];
  let ledger: UserNonFundingLedgerUpdate[];
  try {
    [fills, funding, ledger] = await Promise.all([
      include.has('fill')
        ? readPages('fill', startTime, endTime, maxPages,
            (from, to) => client.getUserFillsByTime({ user: address, startTime: from, endTime: to, aggregateByTime: false }),
            internal)
        : Promise.resolve([]),
      include.has('funding')
        ? readPages('funding', startTime, endTime, maxPages,
            (from, to) => client.getUserFundingHistory({ user: address, startTime: from, endTime: to }),
            internal)
        : Promise.resolve([]),
      include.has('ledger')
        ? readPages('ledger', startTime, endTime, maxPages,
            (from, to) => client.getUserNonFundingLedgerUpdates({ user: address, startTime: from, endTime: to }),
            internal)
        : Promise.resolve([]),
    ]);
  } catch (error) {
    controller.abort(error);
    throw error;
  } finally {
    signal?.removeEventListener('abort', abort);
  }

  if (coins) {
    fills = fills.filter((row) => coins.has(row.coin));
    funding = funding.filter((row) => coins.has(row.delta.coin));
  }
  const markets = new Map<string, AccountMarketHistorySummary>();
  const market = (coin: string): AccountMarketHistorySummary => {
    let value = markets.get(coin);
    if (!value) {
      value = { coin, fills: 0, buyVolume: 0, sellVolume: 0, closedPnl: 0, fundingPayments: 0 };
      markets.set(coin, value);
    }
    return value;
  };
  for (const fill of fills) {
    const summary = market(fill.coin);
    const volume = numeric(fill.px, 'fill price') * numeric(fill.sz, 'fill size');
    if (fill.side === 'B') summary.buyVolume += volume;
    else if (fill.side === 'A') summary.sellVolume += volume;
    else throw new Error('Hyperliquid returned an invalid fill side');
    summary.fills++;
    summary.closedPnl += numeric(fill.closedPnl, 'closed PnL');
  }
  for (const payment of funding) {
    market(payment.delta.coin).fundingPayments += numeric(payment.delta.usdc, 'funding payment');
  }

  const events: HyperliquidAccountEvent[] = [
    ...ledger.map((data): HyperliquidAccountEvent => ({ kind: 'ledger', time: data.time, data })),
    ...fills.map((data): HyperliquidAccountEvent => ({ kind: 'fill', time: data.time, data })),
    ...funding.map((data): HyperliquidAccountEvent => ({ kind: 'funding', time: data.time, data })),
  ];
  events.sort((a, b) => a.time - b.time);
  signal?.throwIfAborted();
  return {
    requestedAddress,
    address,
    startTime,
    endTime,
    events,
    markets: [...markets.values()].sort((a, b) => (a.coin < b.coin ? -1 : a.coin > b.coin ? 1 : 0)),
    counts: { fill: fills.length, funding: funding.length, ledger: ledger.length },
  };
}

function csvCell(value: string): string {
  const safe = /^[\s]*[=+@-]/.test(value) || /^[\t\r\n]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

function csvNumber(value: string): string {
  return /^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value) ? value : csvCell(value);
}

/** Exports account history as CSV in Node.js or the browser. Original event data is included as JSON. */
export function exportHyperliquidAccountHistoryCsv(history: HyperliquidAccountHistory): string {
  const lines = [
    ['time_utc', 'time_ms', 'account', 'kind', 'coin', 'ledger_type', 'side', 'price', 'size',
      'closed_pnl', 'funding_payment', 'transaction_hash', 'data'].join(','),
  ];
  for (const event of history.events) {
    let coin = '';
    let ledgerType = '';
    let side = '';
    let price = '';
    let size = '';
    let closedPnl = '';
    let fundingPayment = '';
    if (event.kind === 'fill') {
      coin = event.data.coin;
      side = event.data.side === 'B' ? 'buy' : 'sell';
      price = csvNumber(event.data.px);
      size = csvNumber(event.data.sz);
      closedPnl = csvNumber(event.data.closedPnl);
    } else if (event.kind === 'funding') {
      coin = event.data.delta.coin;
      fundingPayment = csvNumber(event.data.delta.usdc);
    } else {
      ledgerType = event.data.delta.type;
    }
    lines.push([
      csvCell(new Date(event.time).toISOString()),
      String(event.time),
      csvCell(history.address),
      csvCell(event.kind),
      csvCell(coin),
      csvCell(ledgerType),
      csvCell(side),
      price,
      size,
      closedPnl,
      fundingPayment,
      csvCell(event.data.hash),
      csvCell(JSON.stringify(event.data)),
    ].join(','));
  }
  return lines.join('\r\n') + '\r\n';
}

/** Reads chart-ready account value and PnL samples for a public Hyperliquid account. */
export async function getHyperliquidPortfolioHistory(
  options: PortfolioHistoryOptions,
): Promise<HyperliquidPortfolioHistory> {
  const requestedAddress = validateAddress(options.address);
  const period = options.period ?? 'week';
  if (!periods.includes(period)) throw new Error(`Unknown Hyperliquid portfolio period: ${String(period)}`);
  const client = options.client ?? getPublicRestClient(options.testnet ?? false);
  const signal = options.signal;
  const address = await resolveAccount(client, requestedAddress, options.resolveApiWallet ?? true, signal);
  signal?.throwIfAborted();
  const entries: PortfolioEntry[] = await client.getPortfolio({ user: address });
  signal?.throwIfAborted();
  const entry = entries.find(([name]) => name === period);
  if (!entry) throw new Error(`Hyperliquid did not return portfolio history for period: ${period}`);

  const series = (values: Array<[time: number, value: string]>, field: string) => {
    const points = new Map<number, { time: number; value: number }>();
    for (const [time, value] of values) {
      if (!Number.isSafeInteger(time) || time < 0) {
        throw new Error(`Hyperliquid returned an invalid timestamp in ${field}`);
      }
      points.set(time, { time, value: numeric(value, field) });
    }
    return [...points.values()].sort((a, b) => a.time - b.time);
  };
  const accountValue = series(entry[1].accountValueHistory, 'account value');
  const pnl = series(entry[1].pnlHistory, 'portfolio PnL');
  let peak = -Infinity;
  let drawdown = 0;
  for (const point of pnl) {
    peak = Math.max(peak, point.value);
    drawdown = Math.max(drawdown, peak - point.value);
  }
  const first = pnl[0];
  const last = pnl[pnl.length - 1];
  return {
    requestedAddress,
    address,
    period,
    accountValue,
    pnl,
    volume: numeric(entry[1].vlm, 'portfolio volume'),
    pnlChange: first && last ? last.value - first.value : null,
    maxPnlDrawdown: pnl.length ? drawdown : null,
  };
}
