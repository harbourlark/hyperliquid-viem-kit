import type { FundingHistory, RestClient } from '@siebly/hyperliquid-api';
import { getPublicRestClient, resolveCoin } from './assets.js';

export interface FundingHistoryOptions {
  coin: string;
  /** Inclusive Unix timestamp in milliseconds. Defaults to seven days before endTime. */
  startTime?: number;
  /** Inclusive Unix timestamp in milliseconds. Defaults to the current time. */
  endTime?: number;
  /** Maximum number of requests. Reaching this limit with more data throws an error. */
  maxPages?: number;
  testnet?: boolean;
  client?: RestClient;
}

export interface HyperliquidFundingHistory {
  coin: string;
  startTime: number;
  endTime: number;
  history: FundingHistory[];
  /** Sum of the recorded funding rates, as a fraction. */
  totalFundingRate: number;
  averageFundingRate: number | null;
  minFundingRate: number | null;
  maxFundingRate: number | null;
  positivePeriods: number;
  negativePeriods: number;
}

function parseNumber(value: string, field: string): number {
  const n = Number(value);
  if (typeof value !== 'string' || value.trim() === '' || !Number.isFinite(n)) {
    throw new Error(`Hyperliquid returned an invalid ${field}`);
  }
  return n;
}

/** Reads paginated public funding history for a native or HIP-3 perpetual market. */
export async function getHyperliquidFundingHistory(
  options: FundingHistoryOptions,
): Promise<HyperliquidFundingHistory> {
  const input = options.coin.trim();
  if (!input) throw new Error('Market coin symbol must not be empty');
  const endTime = options.endTime ?? Date.now();
  const startTime = options.startTime ?? endTime - 7 * 24 * 60 * 60 * 1000;
  if (
    !Number.isSafeInteger(startTime) ||
    !Number.isSafeInteger(endTime) ||
    startTime < 0 ||
    endTime < startTime
  ) {
    throw new Error('Funding history requires valid millisecond timestamps with startTime <= endTime');
  }
  const maxPages = options.maxPages ?? 100;
  if (!Number.isSafeInteger(maxPages) || maxPages < 1) {
    throw new Error('maxPages must be a positive integer');
  }

  const client = options.client ?? getPublicRestClient(options.testnet ?? false);
  const asset = await resolveCoin(client, input);
  if (asset.kind !== 'perp' && asset.kind !== 'hip3') {
    throw new Error(`Funding history is only available for perpetual markets: ${asset.canonicalName}`);
  }
  const coin = asset.canonicalName;
  const rows = new Map<number, FundingHistory>();
  let cursor = startTime;
  let complete = false;
  for (let pageNumber = 0; pageNumber < maxPages; pageNumber++) {
    const page = await client.getFundingHistory({ coin, startTime: cursor, endTime });
    let newest = -1;
    for (const row of page) {
      if (!Number.isSafeInteger(row.time)) {
        throw new Error('Hyperliquid returned an invalid funding timestamp');
      }
      newest = Math.max(newest, row.time);
      if (row.time >= startTime && row.time <= endTime) {
        parseNumber(row.fundingRate, 'funding rate');
        parseNumber(row.premium, 'funding premium');
        rows.set(row.time, row);
      }
    }
    if (page.length === 0) {
      complete = true;
      break;
    }
    if (newest < cursor) {
      throw new Error('Hyperliquid funding history pagination did not advance');
    }
    if (page.length < 500 || newest >= endTime) {
      complete = true;
      break;
    }
    cursor = newest + 1;
  }
  if (!complete) {
    throw new Error(`Funding history reached maxPages (${maxPages}); increase maxPages or shorten the time range`);
  }

  const history = [...rows.values()].sort((a, b) => a.time - b.time);
  let totalFundingRate = 0;
  let minFundingRate: number | null = null;
  let maxFundingRate: number | null = null;
  let positivePeriods = 0;
  let negativePeriods = 0;
  for (const row of history) {
    const rate = Number(row.fundingRate);
    totalFundingRate += rate;
    minFundingRate = minFundingRate === null ? rate : Math.min(minFundingRate, rate);
    maxFundingRate = maxFundingRate === null ? rate : Math.max(maxFundingRate, rate);
    if (rate > 0) positivePeriods++;
    if (rate < 0) negativePeriods++;
  }
  return {
    coin,
    startTime,
    endTime,
    history,
    totalFundingRate,
    averageFundingRate: history.length ? totalFundingRate / history.length : null,
    minFundingRate,
    maxFundingRate,
    positivePeriods,
    negativePeriods,
  };
}
