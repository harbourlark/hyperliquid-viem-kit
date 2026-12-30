import {
  WebsocketClient,
  type OrderBookResponse,
  type WebsocketMessageEvent,
  type WebsocketSubscription,
} from '@siebly/hyperliquid-api';
import { isAddress, type Address } from 'viem';
import { resolveCoin } from './assets.js';

type StreamData<K extends WebsocketMessageEvent['channel']> = Extract<
  WebsocketMessageEvent,
  { channel: K }
>['data'];

export interface HyperliquidStreamOptions {
  coin: string;
  userAddress?: Address;
  testnet?: boolean;
  onOrderBook?: (book: OrderBookResponse) => void;
  /** Receives both perpetual activeAssetCtx and spot activeSpotAssetCtx data. */
  onAssetContext?: (event: StreamData<'activeAssetCtx' | 'activeSpotAssetCtx'>) => void;
  onTrades?: (trades: StreamData<'trades'>) => void;
  /** Requires userAddress. The first event may be a snapshot (isSnapshot: true). */
  onUserFills?: (event: StreamData<'userFills'>) => void;
  onMessage?: (event: WebsocketMessageEvent) => void;
  onError?: (error: unknown) => void;
}

export interface HyperliquidStreamHandle {
  client: WebsocketClient;
  /** Canonical Hyperliquid coin name used for this subscription. */
  coin: string;
  close: () => void;
}

/**
 * Streams live Hyperliquid L2 order book and asset context updates (plus
 * optional trades, user fills and account state) via
 * @siebly/hyperliquid-api WebsocketClient.
 */
export async function streamHyperliquidMarket(
  options: HyperliquidStreamOptions,
): Promise<HyperliquidStreamHandle> {
  const input = options.coin.trim();
  if (!input) {
    throw new Error('Stream coin symbol must not be empty');
  }
  if (options.userAddress !== undefined && !isAddress(options.userAddress)) {
    throw new Error(`Invalid EVM userAddress: ${options.userAddress}`);
  }
  if (options.onUserFills && !options.userAddress) {
    throw new Error('onUserFills requires userAddress');
  }

  const client = new WebsocketClient({
    testnet: options.testnet ?? false,
  });

  try {
    const asset = await resolveCoin(client, input);
    const coin = asset.canonicalName;

    client.on('message', (event: WebsocketMessageEvent) => {
      options.onMessage?.(event);
      switch (event.channel) {
        case 'l2Book':
          options.onOrderBook?.(event.data);
          break;
        case 'activeAssetCtx':
        case 'activeSpotAssetCtx':
          options.onAssetContext?.(event.data);
          break;
        case 'trades':
          options.onTrades?.(event.data);
          break;
        case 'userFills':
          options.onUserFills?.(event.data);
          break;
      }
    });

    client.on('exception', (err: unknown) => {
      options.onError?.(err);
    });

    const subscriptions: WebsocketSubscription[] = [
      { type: 'l2Book', coin },
      { type: 'activeAssetCtx', coin },
    ];

    if (options.onTrades) {
      subscriptions.push({ type: 'trades', coin });
    }

    if (options.userAddress) {
      const dex = asset.kind === 'hip3' ? { dex: coin.split(':')[0]! } : {};
      subscriptions.push(
        { type: 'openOrders', user: options.userAddress, ...dex },
        { type: 'clearinghouseState', user: options.userAddress, ...dex },
      );
      if (options.onUserFills) {
        subscriptions.push({ type: 'userFills', user: options.userAddress });
      }
    }

    await client.subscribe(subscriptions);

    return {
      client,
      coin,
      close: () => {
        client.close();
      },
    };
  } catch (error) {
    client.close();
    throw error;
  }
}
