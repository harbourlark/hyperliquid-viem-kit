import { RestClient, type ResolvedAsset, type WebsocketClient } from '@siebly/hyperliquid-api';

const publicClients = new Map<boolean, RestClient>();

/** Reuses one public SDK client per network so asset metadata stays cached. */
export function getPublicRestClient(testnet = false): RestClient {
  let client = publicClients.get(testnet);
  if (!client) {
    client = new RestClient({ testnet });
    publicClients.set(testnet, client);
  }
  return client;
}

export function resolveCoin(client: RestClient | WebsocketClient, coin: string): Promise<ResolvedAsset> {
  return client.resolveAsset(coin.trim());
}
