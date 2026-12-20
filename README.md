# hyperliquid-viem-kit

Strict TypeScript toolkit bridging [viem](https://viem.sh/) wallets and Arbitrum RPC with [`@siebly/hyperliquid-api`](https://github.com/sieblyio/hyperliquid-api) for Hyperliquid perpetuals, L2 order books, WebSocket streams, and dry-run-first limit orders.

## Why this exists

`@siebly/hyperliquid-api` accepts a portable `HyperliquidSigner` interface using positional `signTypedData(domain, types, value)`, whereas `viem` accounts and `WalletClient` instances expect `signTypedData({ domain, types, primaryType, message })`.

This package provides a small, typed adapter (`createViemSigner` and `createHyperliquidClientFromViem`) plus ready-to-use helpers for:

- **viem EIP-712 signer adapter**: wrap any `viem` `LocalAccount` (such as `privateKeyToAccount`) or `WalletClient` directly into `@siebly/hyperliquid-api` `RestClient`, with automatic `primaryType` resolution.
- **Cross-layer account overview**: read Arbitrum One ETH and USDC balances via `viem` `PublicClient` alongside Hyperliquid L1 perpetuals margin, open positions, open orders, and spot balances via `@siebly/hyperliquid-api`.
- **Market data and funding snapshots**: fetch L2 order book depth, spread in bps, recent OHLCV candles, and predicted funding rates without hand-written REST calls.
- **Live WebSocket streaming**: subscribe to `l2Book`, `activeAssetCtx`, and optional wallet-scoped `openOrders` / `clearinghouseState` events through `WebsocketClient`.
- **Guarded limit orders**: `prepareOrSubmitLimitOrder` defaults to `dryRun: true` and checks order notional (`maxNotionalUsd`) and distance from live mid price (`maxPriceDeviationBps`) before submitting.

## Quick start

```bash
npm install
npm run typecheck
npm run build
npm run smoke
```

`npm run smoke` runs live against Arbitrum One and Hyperliquid mainnet with no API keys required: it verifies an ephemeral `viem` EIP-712 signature round-trip with `recoverTypedDataAddress`, reads a live cross-layer Arbitrum + Hyperliquid L1 snapshot, fetches BTC/ETH/SOL order books, candles, and predicted funding, runs a dry-run guarded limit order, and confirms live `l2Book` and `activeAssetCtx` WebSocket frames.

## Usage

### 1. Wire a viem account into `@siebly/hyperliquid-api`

```ts
import { privateKeyToAccount } from 'viem/accounts';
import { createHyperliquidClientFromViem } from 'hyperliquid-viem-kit';

const account = privateKeyToAccount(process.env.HYPERLIQUID_AGENT_KEY as `0x${string}`);
const client = createHyperliquidClientFromViem(account);

const mids = await client.getAllMids();
console.log('BTC mid:', mids.BTC);
```

### 2. Cross-layer Arbitrum + Hyperliquid L1 overview

```ts
import { getCrossLayerAccountOverview } from 'hyperliquid-viem-kit';

const overview = await getCrossLayerAccountOverview({
  address: '0xdfc24b077bc1425ad1dea75bcb6f8158e10df303',
});

console.log('Arbitrum USDC:', overview.arbitrum.usdcBalance);
console.log('Hyperliquid perp account value:', overview.hyperliquid.perpAccountValueUsd);
```

### 3. Guarded dry-run limit order

```ts
import { prepareOrSubmitLimitOrder } from 'hyperliquid-viem-kit';

const preview = await prepareOrSubmitLimitOrder({
  clientOrSigner: client,
  coin: 'BTC',
  side: 'buy',
  price: '45000',
  size: '0.001',
  postOnly: true,
  dryRun: true, // set false explicitly to submit
  maxNotionalUsd: 500,
  maxPriceDeviationBps: 1000,
});

console.log(preview.request);
```

### 4. Stream live L2 order book and asset context

```ts
import { streamHyperliquidMarket } from 'hyperliquid-viem-kit';

const stream = await streamHyperliquidMarket({
  coin: 'BTC',
  onOrderBook: (book) => {
    console.log('Top bid:', book.levels[0][0]?.px, 'Top ask:', book.levels[1][0]?.px);
  },
});

// Later:
stream.close();
```

## Security notes

- Use a dedicated Hyperliquid API/agent wallet with minimum required permissions rather than a main hot wallet private key.
- Never commit private keys or API secrets to version control; load them from environment variables or a secret manager.
- If you also connect centralised exchange API keys across other Siebly SDKs, always enable strict IP whitelists and grant only the minimum permissions needed for your workflow.

## Docs and related Siebly SDKs

- Hyperliquid TypeScript SDK docs: [docs.siebly.com/hyperliquid/](https://docs.siebly.com/hyperliquid/)
- Full Siebly SDK documentation: [docs.siebly.com](https://docs.siebly.com/)
- Siebly sites: [siebly.io](https://siebly.io/) and [siebly.com](https://siebly.com/)

All 10 active open-source TypeScript exchange SDKs maintained by Siebly:

| Exchange | npm package | GitHub repository |
| --- | --- | --- |
| Hyperliquid | `@siebly/hyperliquid-api` | [sieblyio/hyperliquid-api](https://github.com/sieblyio/hyperliquid-api) |
| Binance | `binance` | [sieblyio/binance](https://github.com/sieblyio/binance) |
| Bybit | `bybit-api` | [sieblyio/bybit-api](https://github.com/sieblyio/bybit-api) |
| OKX | `okx-api` | [sieblyio/okx-api](https://github.com/sieblyio/okx-api) |
| Bitget | `bitget-api` | [sieblyio/bitget-api](https://github.com/sieblyio/bitget-api) |
| KuCoin | `kucoin-api` | [sieblyio/kucoin-api](https://github.com/sieblyio/kucoin-api) |
| Gate.io | `gateio-api` | [sieblyio/gateio-api](https://github.com/sieblyio/gateio-api) |
| Coinbase | `coinbase-api` | [sieblyio/coinbase-api](https://github.com/sieblyio/coinbase-api) |
| Kraken | `@siebly/kraken-api` | [sieblyio/kraken-api](https://github.com/sieblyio/kraken-api) |
| HTX | `@siebly/htx-api` | [sieblyio/htx-api](https://github.com/sieblyio/htx-api) |

## License

MIT
