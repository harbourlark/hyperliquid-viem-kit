import {
  RestClient,
  type ExchangeResponse,
  type OrderResponseData,
  type OrderSide,
  type SubmitLimitOrderRequest,
  type SubmitMarketOrderRequest,
} from '@siebly/hyperliquid-api';
import { resolveCoin } from './assets.js';
import { createHyperliquidClientFromViem, type ViemSignerInput } from './signer.js';

export interface OrderGuardInput {
  referencePrice: number;
  liveMidPrice: number;
  size: number;
  maxNotionalUsd?: number;
  maxPriceDeviationBps?: number;
}

export interface OrderGuardEvaluation {
  notionalUsd: number;
  deviationBps: number;
  maxNotionalUsd: number;
  maxPriceDeviationBps: number;
}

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

export interface GuardedMarketOrderOptions {
  /** Either a preconfigured RestClient or a viem LocalAccount / WalletClient. */
  clientOrSigner: RestClient | ViemSignerInput;
  coin: string;
  side: OrderSide;
  size: string;
  /** Optional slippage fraction passed to submitMarketOrder (default 0.005 = 50 bps; max 0.25). */
  maxSlippage?: number;
  reduceOnly?: boolean;
  clientOrderId?: string;
  testnet?: boolean;
  /** Defaults to true. Set false explicitly to submit to Hyperliquid. */
  dryRun?: boolean;
  /** Maximum estimated order notional in USD allowed by the safety guard (default 1000). */
  maxNotionalUsd?: number;
}

export interface GuardedMarketOrderResult {
  dryRun: boolean;
  walletAddress: string;
  liveMidPrice: number;
  estimatedNotionalUsd: number;
  maxSlippage: number;
  request: SubmitMarketOrderRequest;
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
 * Pure guardrail check for order notional (USD) and distance from live mid price (bps).
 * Throws an Error when any bound is breached or invalid.
 */
export function evaluateOrderGuards(input: OrderGuardInput): OrderGuardEvaluation {
  const maxNotionalUsd = input.maxNotionalUsd ?? 1_000;
  const maxPriceDeviationBps = input.maxPriceDeviationBps ?? 1_000;

  if (!Number.isFinite(input.referencePrice) || input.referencePrice <= 0) {
    throw new Error(`Invalid referencePrice: ${input.referencePrice}`);
  }
  if (!Number.isFinite(input.liveMidPrice) || input.liveMidPrice <= 0) {
    throw new Error(`Invalid liveMidPrice: ${input.liveMidPrice}`);
  }
  if (!Number.isFinite(input.size) || input.size <= 0) {
    throw new Error(`Invalid size: ${input.size}`);
  }
  if (!Number.isFinite(maxNotionalUsd) || maxNotionalUsd <= 0) {
    throw new Error(`Invalid maxNotionalUsd guard: ${maxNotionalUsd}`);
  }
  if (!Number.isFinite(maxPriceDeviationBps) || maxPriceDeviationBps < 0) {
    throw new Error(`Invalid maxPriceDeviationBps guard: ${maxPriceDeviationBps}`);
  }

  const notionalUsd = Number((input.referencePrice * input.size).toFixed(4));
  const deviationBps = Number(
    ((Math.abs(input.referencePrice - input.liveMidPrice) / input.liveMidPrice) * 10_000).toFixed(2),
  );

  if (notionalUsd > maxNotionalUsd) {
    throw new Error(
      `Order notional $${notionalUsd.toFixed(2)} exceeds maxNotionalUsd guard ($${maxNotionalUsd.toFixed(2)})`,
    );
  }
  if (deviationBps > maxPriceDeviationBps) {
    throw new Error(
      `Order price ${input.referencePrice} is ${deviationBps} bps from live mid ${input.liveMidPrice} (limit: ${maxPriceDeviationBps} bps)`,
    );
  }

  return {
    notionalUsd,
    deviationBps,
    maxNotionalUsd,
    maxPriceDeviationBps,
  };
}

function resolveClient(clientOrSigner: RestClient | ViemSignerInput, testnet: boolean): RestClient {
  return clientOrSigner instanceof RestClient
    ? clientOrSigner
    : createHyperliquidClientFromViem(clientOrSigner, { testnet });
}

async function fetchWalletAndLiveMid(
  client: RestClient,
  coinInput: string,
): Promise<{ walletAddress: string; liveMidPrice: number; coin: string }> {
  const { canonicalName: coin } = await resolveCoin(client, coinInput);
  const [walletAddress, book] = await Promise.all([
    client.getAccountAddress(),
    client.getOrderBook({ coin }),
  ]);

  const bestBid = book?.levels[0][0] ? Number.parseFloat(book.levels[0][0].px) : null;
  const bestAsk = book?.levels[1][0] ? Number.parseFloat(book.levels[1][0].px) : null;
  if (bestBid === null || bestAsk === null) {
    throw new Error(`Could not determine live mid price for ${coin}`);
  }

  return {
    walletAddress,
    liveMidPrice: (bestBid + bestAsk) / 2,
    coin,
  };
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
  let coin = options.coin.trim();

  if (!coin) {
    throw new Error('Order coin symbol must not be empty');
  }

  const priceNum = parseStrictPositiveNumber(options.price, 'limit price');
  const sizeNum = parseStrictPositiveNumber(options.size, 'order size');

  const client = resolveClient(options.clientOrSigner, options.testnet ?? false);
  const accountAndMarket = await fetchWalletAndLiveMid(client, coin);
  const { walletAddress, liveMidPrice } = accountAndMarket;
  coin = accountAndMarket.coin;

  const { notionalUsd, deviationBps } = evaluateOrderGuards({
    referencePrice: priceNum,
    liveMidPrice,
    size: sizeNum,
    maxNotionalUsd,
    maxPriceDeviationBps,
  });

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

/**
 * Validates a Hyperliquid market order against live L2 mid price, estimated USD
 * notional cap, and slippage bounds (0 < maxSlippage <= 0.25). Defaults to
 * dryRun: true so callers can inspect the typed SubmitMarketOrderRequest first.
 */
export async function prepareOrSubmitMarketOrder(
  options: GuardedMarketOrderOptions,
): Promise<GuardedMarketOrderResult> {
  const dryRun = options.dryRun ?? true;
  const maxNotionalUsd = options.maxNotionalUsd ?? 1_000;
  const maxSlippage = options.maxSlippage ?? 0.005;
  let coin = options.coin.trim();

  if (!coin) {
    throw new Error('Order coin symbol must not be empty');
  }
  if (!Number.isFinite(maxSlippage) || maxSlippage <= 0 || maxSlippage > 0.25) {
    throw new Error(`Invalid maxSlippage guard (must be > 0 and <= 0.25): ${maxSlippage}`);
  }

  const sizeNum = parseStrictPositiveNumber(options.size, 'order size');

  const client = resolveClient(options.clientOrSigner, options.testnet ?? false);
  const accountAndMarket = await fetchWalletAndLiveMid(client, coin);
  const { walletAddress, liveMidPrice } = accountAndMarket;
  coin = accountAndMarket.coin;

  const { notionalUsd: estimatedNotionalUsd } = evaluateOrderGuards({
    referencePrice: liveMidPrice,
    liveMidPrice,
    size: sizeNum,
    maxNotionalUsd,
    maxPriceDeviationBps: 0,
  });

  const request: SubmitMarketOrderRequest = {
    symbol: coin,
    side: options.side,
    size: options.size.trim(),
    maxSlippage,
    ...(options.reduceOnly !== undefined ? { reduceOnly: options.reduceOnly } : {}),
    ...(options.clientOrderId ? { clientOrderId: options.clientOrderId } : {}),
  };

  if (dryRun) {
    return {
      dryRun: true,
      walletAddress,
      liveMidPrice,
      estimatedNotionalUsd,
      maxSlippage,
      request,
    };
  }

  const response = await client.submitMarketOrder(request);
  return {
    dryRun: false,
    walletAddress,
    liveMidPrice,
    estimatedNotionalUsd,
    maxSlippage,
    request,
    response,
  };
}
