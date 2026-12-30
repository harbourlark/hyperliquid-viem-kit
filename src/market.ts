import {
  type RestClient,
  type Candle,
  type CandleInterval,
  type OrderBookResponse,
  type PredictedFundingQuote,
} from '@siebly/hyperliquid-api';
import { getPublicRestClient, resolveCoin } from './assets.js';

export interface MarketSnapshotOptions {
  coin: string;
  candleInterval?: CandleInterval;
  candleLookbackMs?: number;
  testnet?: boolean;
  client?: RestClient;
}

export interface BatchMarketSnapshotOptions {
  coins: readonly string[];
  candleInterval?: CandleInterval;
  candleLookbackMs?: number;
  testnet?: boolean;
  client?: RestClient;
}

export interface HyperliquidMarketSnapshot {
  coin: string;
  bestBid: number | null;
  bestAsk: number | null;
  midPrice: number | null;
  spreadBps: number | null;
  bidLevels: number;
  askLevels: number;
  orderBook: OrderBookResponse | null;
  candles: Candle[];
  predictedFunding: PredictedFundingQuote | null;
  fetchedAt: string;
}

type PredictedFundingRatesResult = Awaited<ReturnType<RestClient['getPredictedFundingRates']>>;

function extractPredictedFunding(
  predictedFundings: PredictedFundingRatesResult,
  coin: string,
): PredictedFundingQuote | null {
  const coinEntry = predictedFundings.find(([entryCoin]) => entryCoin === coin);
  if (!coinEntry) {
    return null;
  }
  const hlVenue = coinEntry[1].find(([venue]) => venue === 'HlPerp');
  return hlVenue?.[1] ?? null;
}

function buildSnapshot(
  coin: string,
  orderBook: OrderBookResponse | null,
  candles: Candle[],
  predictedFundings: PredictedFundingRatesResult,
  fetchedAt: string,
): HyperliquidMarketSnapshot {
  const bids = orderBook?.levels[0] ?? [];
  const asks = orderBook?.levels[1] ?? [];
  const bestBid = bids[0] ? Number.parseFloat(bids[0].px) : null;
  const bestAsk = asks[0] ? Number.parseFloat(asks[0].px) : null;
  const midPrice =
    bestBid !== null && bestAsk !== null ? (bestBid + bestAsk) / 2 : null;
  const spreadBps =
    bestBid !== null && bestAsk !== null && midPrice !== null && midPrice > 0
      ? Number((((bestAsk - bestBid) / midPrice) * 10_000).toFixed(4))
      : null;

  return {
    coin,
    bestBid,
    bestAsk,
    midPrice,
    spreadBps,
    bidLevels: bids.length,
    askLevels: asks.length,
    orderBook,
    candles,
    predictedFunding: extractPredictedFunding(predictedFundings, coin),
    fetchedAt,
  };
}

/**
 * Fetches live L2 order book depth, recent OHLCV candles, and Hyperliquid's
 * predicted funding rate for a perpetual, HIP-3 or spot market via @siebly/hyperliquid-api.
 */
export async function getHyperliquidMarketSnapshot(
  options: MarketSnapshotOptions,
): Promise<HyperliquidMarketSnapshot> {
  const coinInput = options.coin.trim();
  if (!coinInput) {
    throw new Error('Market coin symbol must not be empty');
  }

  const interval: CandleInterval = options.candleInterval ?? '1h';
  const lookbackMs = options.candleLookbackMs ?? 24 * 60 * 60 * 1000;
  if (!Number.isFinite(lookbackMs) || lookbackMs <= 0) {
    throw new Error(`Invalid candleLookbackMs: ${options.candleLookbackMs}`);
  }

  const client = options.client ?? getPublicRestClient(options.testnet ?? false);
  const { canonicalName: coin } = await resolveCoin(client, coinInput);
  const now = Date.now();

  const [orderBook, candles, predictedFundings] = await Promise.all([
    client.getOrderBook({ coin }),
    client.getCandles({
      coin,
      interval,
      startTime: now - lookbackMs,
      endTime: now,
    }),
    client.getPredictedFundingRates(),
  ]);

  return buildSnapshot(coin, orderBook, candles, predictedFundings, new Date().toISOString());
}

/**
 * Fetches live L2 order book depth, OHLCV candles, and predicted funding rates
 * for multiple perpetual coins in parallel while calling getPredictedFundingRates() once.
 */
export async function getHyperliquidMarketSnapshots(
  options: BatchMarketSnapshotOptions,
): Promise<HyperliquidMarketSnapshot[]> {
  const uniqueCoins = Array.from(
    new Set(
      options.coins
        .map((raw) => raw.trim())
        .filter((coin) => coin.length > 0),
    ),
  );
  if (uniqueCoins.length === 0) {
    throw new Error('Market coins list must contain at least one non-empty symbol');
  }

  const interval: CandleInterval = options.candleInterval ?? '1h';
  const lookbackMs = options.candleLookbackMs ?? 24 * 60 * 60 * 1000;
  if (!Number.isFinite(lookbackMs) || lookbackMs <= 0) {
    throw new Error(`Invalid candleLookbackMs: ${options.candleLookbackMs}`);
  }

  const client = options.client ?? getPublicRestClient(options.testnet ?? false);
  const resolved = await Promise.all(uniqueCoins.map((coin) => resolveCoin(client, coin)));
  const coins = Array.from(new Set(resolved.map((asset) => asset.canonicalName)));
  const now = Date.now();

  const [predictedFundings, perCoin] = await Promise.all([
    client.getPredictedFundingRates(),
    Promise.all(
      coins.map(async (coin) => {
        const [orderBook, candles] = await Promise.all([
          client.getOrderBook({ coin }),
          client.getCandles({
            coin,
            interval,
            startTime: now - lookbackMs,
            endTime: now,
          }),
        ]);
        return { coin, orderBook, candles };
      }),
    ),
  ]);

  const fetchedAt = new Date().toISOString();
  return perCoin.map(({ coin, orderBook, candles }) =>
    buildSnapshot(coin, orderBook, candles, predictedFundings, fetchedAt),
  );
}
