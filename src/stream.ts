import {
  WebsocketClient,
  type OrderBookResponse,
  type WebsocketMessageEvent,
  type WebsocketSubscription,
} from '@siebly/hyperliquid-api';
import { isAddress, type Address } from 'viem';

export interface HyperliquidStreamOptions {
  coin: string;
  userAddress?: Address;
  testnet?: boolean;
  onOrderBook?: (book: OrderBookResponse) => void;
  onMessage?: (event: WebsocketMessageEvent) => void;
  onError?: (error: unknown) => void;
}

export interface HyperliquidStreamHandle {
  client: WebsocketClient;
  close: () => void;
}

/**
 * Streams live Hyperliquid L2 order book and asset context updates (plus
 * optional user openOrders and clearinghouseState for a viem address) via
 * @siebly/hyperliquid-api WebsocketClient.
 */
export async function streamHyperliquidMarket(
  options: HyperliquidStreamOptions,
): Promise<HyperliquidStreamHandle> {
  const coin = options.coin.trim().toUpperCase();
  if (!coin) {
    throw new Error('Stream coin symbol must not be empty');
  }
  if (options.userAddress !== undefined && !isAddress(options.userAddress)) {
    throw new Error(`Invalid EVM userAddress: ${options.userAddress}`);
  }

  const client = new WebsocketClient({
    testnet: options.testnet ?? false,
  });

  client.on('message', (event: WebsocketMessageEvent) => {
    options.onMessage?.(event);
    if (event.channel === 'l2Book') {
      options.onOrderBook?.(event.data);
    }
  });

  client.on('exception', (err: unknown) => {
    options.onError?.(err);
  });

  const subscriptions: WebsocketSubscription[] = [
    { type: 'l2Book', coin },
    { type: 'activeAssetCtx', coin },
  ];

  if (options.userAddress) {
    subscriptions.push(
      { type: 'openOrders', user: options.userAddress },
      { type: 'clearinghouseState', user: options.userAddress },
    );
  }

  await client.subscribe(subscriptions);

  return {
    client,
    close: () => {
      client.close();
    },
  };
}
