import {
  RestClient,
  type Candle,
  type CandleInterval,
  type OrderBookResponse,
  type PredictedFundingQuote,
} from '@siebly/hyperliquid-api';

export interface MarketSnapshotOptions {
  coin: string;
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

/**
 * Fetches live L2 order book depth, recent OHLCV candles, and Hyperliquid's
 * predicted funding rate for a perpetual coin via @siebly/hyperliquid-api.
 */
export async function getHyperliquidMarketSnapshot(
  options: MarketSnapshotOptions,
): Promise<HyperliquidMarketSnapshot> {
  const coin = options.coin.trim().toUpperCase();
  if (!coin) {
    throw new Error('Market coin symbol must not be empty');
  }

  const interval: CandleInterval = options.candleInterval ?? '1h';
  const lookbackMs = options.candleLookbackMs ?? 24 * 60 * 60 * 1000;
  if (!Number.isFinite(lookbackMs) || lookbackMs <= 0) {
    throw new Error(`Invalid candleLookbackMs: ${options.candleLookbackMs}`);
  }

  const now = Date.now();
  const client = options.client ?? new RestClient({ testnet: options.testnet ?? false });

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

  let predictedFunding: PredictedFundingQuote | null = null;
  const coinEntry = predictedFundings.find(([entryCoin]) => entryCoin.toUpperCase() === coin);
  if (coinEntry) {
    const hlVenue = coinEntry[1].find(([venue]) => venue === 'HlPerp');
    predictedFunding = hlVenue?.[1] ?? null;
  }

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
    predictedFunding,
    fetchedAt: new Date().toISOString(),
  };
}
