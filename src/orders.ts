import {
  RestClient,
  type ExchangeResponse,
  type OrderResponseData,
  type OrderSide,
  type SubmitLimitOrderRequest,
} from '@siebly/hyperliquid-api';
import { createHyperliquidClientFromViem, type ViemSignerInput } from './signer.js';

export interface GuardedLimitOrderOptions {
  /** Either a preconfigured RestClient or a viem LocalAccount / WalletClient. */
  clientOrSigner: RestClient | ViemSignerInput;
  coin: string;
  side: OrderSide;
  price: string;
  size: string;
  timeInForce?: 'GTC' | 'IOC';
  postOnly?: boolean;
  reduceOnly?: boolean;
  clientOrderId?: string;
  testnet?: boolean;
  /** Defaults to true. Set false explicitly to submit to Hyperliquid. */
  dryRun?: boolean;
  /** Maximum order notional in USD allowed by the safety guard (default 1000). */
  maxNotionalUsd?: number;
  /** Maximum allowed distance from live mid price in bps (default 1000 = 10%). */
  maxPriceDeviationBps?: number;
}

export interface GuardedLimitOrderResult {
  dryRun: boolean;
  walletAddress: string;
  liveMidPrice: number;
  notionalUsd: number;
  deviationBps: number;
  request: SubmitLimitOrderRequest;
  response?: ExchangeResponse<OrderResponseData>;
}

function parseStrictPositiveNumber(raw: string, label: string): number {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error(`Invalid ${label}: value must not be empty`);
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num <= 0) {
    throw new Error(`Invalid ${label}: ${raw}`);
  }
  return num;
}

/**
 * Validates a Hyperliquid limit order against live order book mid price,
 * notional cap, and price-deviation bounds. Defaults to dryRun: true so callers
 * can inspect the typed SubmitLimitOrderRequest before sending.
 */
export async function prepareOrSubmitLimitOrder(
  options: GuardedLimitOrderOptions,
): Promise<GuardedLimitOrderResult> {
  const dryRun = options.dryRun ?? true;
  const maxNotionalUsd = options.maxNotionalUsd ?? 1_000;
  const maxPriceDeviationBps = options.maxPriceDeviationBps ?? 1_000;
  const coin = options.coin.trim().toUpperCase();

  if (!coin) {
    throw new Error('Order coin symbol must not be empty');
  }
  if (!Number.isFinite(maxNotionalUsd) || maxNotionalUsd <= 0) {
    throw new Error(`Invalid maxNotionalUsd guard: ${maxNotionalUsd}`);
  }
  if (!Number.isFinite(maxPriceDeviationBps) || maxPriceDeviationBps < 0) {
    throw new Error(`Invalid maxPriceDeviationBps guard: ${maxPriceDeviationBps}`);
  }

  const priceNum = parseStrictPositiveNumber(options.price, 'limit price');
  const sizeNum = parseStrictPositiveNumber(options.size, 'order size');

  const client =
    options.clientOrSigner instanceof RestClient
      ? options.clientOrSigner
      : createHyperliquidClientFromViem(options.clientOrSigner, {
          testnet: options.testnet ?? false,
        });

  const [walletAddress, book] = await Promise.all([
    client.getAccountAddress(),
    client.getOrderBook({ coin }),
  ]);

  const bestBid = book?.levels[0][0] ? Number.parseFloat(book.levels[0][0].px) : null;
  const bestAsk = book?.levels[1][0] ? Number.parseFloat(book.levels[1][0].px) : null;
  if (bestBid === null || bestAsk === null) {
    throw new Error(`Could not determine live mid price for ${coin}`);
  }

  const liveMidPrice = (bestBid + bestAsk) / 2;
  const notionalUsd = Number((priceNum * sizeNum).toFixed(4));
  const deviationBps = Number(
    ((Math.abs(priceNum - liveMidPrice) / liveMidPrice) * 10_000).toFixed(2),
  );

  if (notionalUsd > maxNotionalUsd) {
    throw new Error(
      `Order notional $${notionalUsd.toFixed(2)} exceeds maxNotionalUsd guard ($${maxNotionalUsd.toFixed(2)})`,
    );
  }
  if (deviationBps > maxPriceDeviationBps) {
    throw new Error(
      `Order price ${priceNum} is ${deviationBps} bps from live mid ${liveMidPrice} (limit: ${maxPriceDeviationBps} bps)`,
    );
  }

  const request: SubmitLimitOrderRequest = {
    symbol: coin,
    side: options.side,
    price: options.price.trim(),
    size: options.size.trim(),
    ...(options.timeInForce ? { timeInForce: options.timeInForce } : {}),
    ...(options.postOnly !== undefined ? { postOnly: options.postOnly } : {}),
    ...(options.reduceOnly !== undefined ? { reduceOnly: options.reduceOnly } : {}),
    ...(options.clientOrderId ? { clientOrderId: options.clientOrderId } : {}),
  };

  if (dryRun) {
    return {
      dryRun: true,
      walletAddress,
      liveMidPrice,
      notionalUsd,
      deviationBps,
      request,
    };
  }

  const response = await client.submitLimitOrder(request);
  return {
    dryRun: false,
    walletAddress,
    liveMidPrice,
    notionalUsd,
    deviationBps,
    request,
    response,
  };
}
