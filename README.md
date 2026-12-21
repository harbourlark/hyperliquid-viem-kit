# hyperliquid-viem-kit

[![CI](https://github.com/harbourlark/hyperliquid-viem-kit/actions/workflows/ci.yml/badge.svg)](https://github.com/harbourlark/hyperliquid-viem-kit/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/hyperliquid-viem-kit.svg)](https://www.npmjs.com/package/hyperliquid-viem-kit)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-blue.svg)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20-339933.svg)](https://nodejs.org/)
[![Licence: MIT](https://img.shields.io/badge/Licence-MIT-yellow.svg)](./LICENSE)

Strict TypeScript toolkit bridging [viem](https://viem.sh/) wallets and Arbitrum RPC with [`@siebly/hyperliquid-api`](https://github.com/sieblyio/hyperliquid-api) ([docs](https://docs.siebly.com/hyperliquid/)) for live Hyperliquid perpetuals, L2 order books, WebSocket streams, and dry-run-first guarded limit and market orders.

## Why this exists

`@siebly/hyperliquid-api` accepts a portable `HyperliquidSigner` interface using positional `signTypedData(domain, types, value)`, whereas `viem` accounts and `WalletClient` instances expect an options object `signTypedData({ domain, types, primaryType, message })`.

This package bridges the two with a small, strictly typed adapter (`createViemSigner`, `verifyViemEip712Signer`, and `createHyperliquidClientFromViem`) plus production helpers for cross-layer Arbitrum + Hyperliquid L1 account inspection, single and batch live market snapshots, WebSocket streaming, and notional/slippage/deviation-guarded order preparation.

## Architecture

```text
viem LocalAccount / WalletClient        viem PublicClient (Arbitrum One / Sepolia)
              |                                            |
              v                                            v
      createViemSigner()                      ETH + ERC-20 USDC balances
   verifyViemEip712Signer()                                |
              |                                            |
              v                                            v
  @siebly/hyperliquid-api RestClient  <--------------------+
   |              |               |                        |
   v              v               v                        v
getOrderBook   getCandles   submitLimitOrder    getCrossLayerAccountOverview()
getBalances   predictedFunding  submitMarketOrder
   |                        (dryRun + guards)
   v
WebsocketClient (l2Book, activeAssetCtx, openOrders, clearinghouseState)
```

## Quick start

```bash
npm install hyperliquid-viem-kit @siebly/hyperliquid-api viem
```

For local development and live mainnet verification (zero API keys required):

```bash
npm install
npm run typecheck
npm run build
npm test
npm run smoke
```

`npm run smoke` runs live against Arbitrum One and Hyperliquid mainnet:

1. Verifies an ephemeral `viem` EIP-712 signature round-trip via `verifyViemEip712Signer`.
2. Confirms `RestClient` wiring via `createHyperliquidClientFromViem`.
3. Fetches a live cross-layer Arbitrum + Hyperliquid L1 account overview.
4. Fetches live BTC, ETH, and SOL order books, OHLCV candles, and predicted funding rates in one parallel batch via `getHyperliquidMarketSnapshots`.
5. Prepares guarded dry-run limit and market orders against live mid prices.
6. Streams live `l2Book` and `activeAssetCtx` WebSocket frames.
7. Verifies input validation and notional/slippage/price-deviation guardrail rejections.

## Usage

### 1. Wire and verify a viem account with `@siebly/hyperliquid-api`

```ts
import { privateKeyToAccount } from 'viem/accounts';
import {
  createHyperliquidClientFromViem,
  verifyViemEip712Signer,
} from 'hyperliquid-viem-kit';

const account = privateKeyToAccount(process.env.HYPERLIQUID_AGENT_KEY as `0x${string}`);
const check = await verifyViemEip712Signer(account);
if (!check.valid) throw new Error('EIP-712 signer mismatch');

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

### 3. Batch live market snapshots (L2 book, candles, predicted funding)

```ts
import { getHyperliquidMarketSnapshots } from 'hyperliquid-viem-kit';

const snapshots = await getHyperliquidMarketSnapshots({
  coins: ['BTC', 'ETH', 'SOL'],
  candleInterval: '1h',
});

for (const snap of snapshots) {
  console.log(snap.coin, snap.midPrice, snap.spreadBps, snap.predictedFunding?.fundingRate);
}
```

### 4. Guarded dry-run limit and market orders

```ts
import {
  prepareOrSubmitLimitOrder,
  prepareOrSubmitMarketOrder,
} from 'hyperliquid-viem-kit';

const limitPreview = await prepareOrSubmitLimitOrder({
  clientOrSigner: client,
  coin: 'BTC',
  side: 'buy',
  price: '80000',
  size: '0.001',
  postOnly: true,
  dryRun: true, // default; set false explicitly to submit
  maxNotionalUsd: 250,
  maxPriceDeviationBps: 500,
});

const marketPreview = await prepareOrSubmitMarketOrder({
  clientOrSigner: client,
  coin: 'ETH',
  side: 'buy',
  size: '0.05',
  maxSlippage: 0.005, // 50 bps
  dryRun: true,
  maxNotionalUsd: 250,
});

console.log(limitPreview.request, marketPreview.request);
```

### 5. Live WebSocket streaming

```ts
import { streamHyperliquidMarket } from 'hyperliquid-viem-kit';

const stream = await streamHyperliquidMarket({
  coin: 'ETH',
  onOrderBook: (book) => {
    console.log('Best bid:', book.levels[0][0]?.px, 'Best ask:', book.levels[1][0]?.px);
  },
  onError: (err) => console.error(err),
});

// Later:
stream.close();
```

## API Reference

| Export | Purpose |
| --- | --- |
| `createViemSigner(input)` | Wraps a `viem` `LocalAccount` or `WalletClient` into a `@siebly/hyperliquid-api` `HyperliquidSigner`. |
| `verifyViemEip712Signer(input, options?)` | Locally signs and recovers a Hyperliquid EIP-712 `Exchange`/`Agent` probe payload to verify signer wiring. |
| `createHyperliquidClientFromViem(input, options?, networkOptions?)` | Creates a typed `@siebly/hyperliquid-api` `RestClient` backed by a `viem` signer. |
| `createEphemeralAgentAccount()` | Generates a fresh `viem` `LocalAccount` for dedicated Hyperliquid API/agent wallet setups. |
| `getCrossLayerAccountOverview(options)` | Reads Arbitrum ETH/USDC balances via `viem` alongside Hyperliquid L1 margin, positions, orders, and spot balances. |
| `getHyperliquidMarketSnapshot(options)` | Fetches L2 order book depth, spread in bps, OHLCV candles, and predicted funding rate for one coin. |
| `getHyperliquidMarketSnapshots(options)` | Fetches multiple coins in parallel while calling `getPredictedFundingRates()` once. |
| `evaluateOrderGuards(input)` | Pure guardrail validator for order USD notional and mid-price deviation in bps. |
| `prepareOrSubmitLimitOrder(options)` | Validates price, size, notional cap, and distance from live mid price before building or submitting a limit order (defaults to `dryRun: true`). |
| `prepareOrSubmitMarketOrder(options)` | Validates size, estimated USD notional cap, and `maxSlippage` bounds before building or submitting a market order (defaults to `dryRun: true`). |
| `streamHyperliquidMarket(options)` | Streams live `l2Book`, `activeAssetCtx`, and optional wallet-scoped `openOrders` / `clearinghouseState` events over WebSockets. |

## Security and key hygiene

- Always use a **dedicated Hyperliquid API/agent wallet** (which can place and cancel orders but cannot withdraw funds) rather than your main hot wallet private key.
- Never commit private keys, mnemonics, or `.env` files to source control.
- When integrating centralised exchange API keys alongside Hyperliquid in multi-venue backends, enforce **strict IP whitelists** and grant **only the minimum API key permissions** required for the capabilities your service actually uses (read-only keys for market data and monitoring; never enable withdrawal permissions on trading keys).
- Leave `dryRun: true` enabled during local development and CI checks.

## Troubleshooting

- **`Invalid EVM address`**: Verify that `address` or `userAddress` is a valid 42-character `0x...` EVM address.
- **`Order notional exceeds maxNotionalUsd guard` / `Order price is ... bps from live mid`**: Adjust `maxNotionalUsd` or `maxPriceDeviationBps` intentionally only after reviewing the live mid price and order size.
- **`Invalid maxSlippage guard`**: `maxSlippage` must be greater than `0` and at most `0.25` (25%).
- **Arbitrum RPC rate limits**: Pass a dedicated `arbitrumRpcUrl` or preconfigured `publicClient` into `getCrossLayerAccountOverview`.

## Built with the Siebly TypeScript SDK ecosystem

Powered by [`@siebly/hyperliquid-api`](https://github.com/sieblyio/hyperliquid-api) from [Siebly](https://siebly.io/) ([siebly.com](https://siebly.com/) | [Documentation](https://docs.siebly.com/) | [Hyperliquid SDK Docs](https://docs.siebly.com/hyperliquid/)).

All 10 active Siebly TypeScript/JavaScript crypto exchange SDKs:

| Exchange | npm package | GitHub repository |
| --- | --- | --- |
| Hyperliquid | `@siebly/hyperliquid-api` | [sieblyio/hyperliquid-api](https://github.com/sieblyio/hyperliquid-api) |
| Binance | `binance` | [tiagosiebler/binance](https://github.com/tiagosiebler/binance) |
| Bybit | `bybit-api` | [tiagosiebler/bybit-api](https://github.com/tiagosiebler/bybit-api) |
| OKX | `okx-api` | [tiagosiebler/okx-api](https://github.com/tiagosiebler/okx-api) |
| Bitget | `bitget-api` | [tiagosiebler/bitget-api](https://github.com/tiagosiebler/bitget-api) |
| KuCoin | `kucoin-api` | [tiagosiebler/kucoin-api](https://github.com/tiagosiebler/kucoin-api) |
| Gate.io | `gateio-api` | [tiagosiebler/gateio-api](https://github.com/tiagosiebler/gateio-api) |
| Coinbase | `coinbase-api` | [tiagosiebler/coinbase-api](https://github.com/tiagosiebler/coinbase-api) |
| Kraken | `@siebly/kraken-api` | [sieblyio/kraken-api](https://github.com/sieblyio/kraken-api) |
| HTX | `@siebly/htx-api` | [sieblyio/htx-api](https://github.com/sieblyio/htx-api) |

Related open-source starters:
- [harbourlark/hyperliquid-api-mcp](https://github.com/harbourlark/hyperliquid-api-mcp) (Hyperliquid MCP server)
- [harbourlark/hyperliquid-cli](https://github.com/harbourlark/hyperliquid-cli) (Hyperliquid terminal CLI)
- [harbourlark/hyperliquid-ws-stream](https://github.com/harbourlark/hyperliquid-ws-stream) (Hyperliquid WebSocket streaming helper)
- [harbourlark/tradingview-hyperliquid-webhook](https://github.com/harbourlark/tradingview-hyperliquid-webhook) (TradingView webhook server for Hyperliquid)
- [harbourlark/crypto-exchange-mcp-server](https://github.com/harbourlark/crypto-exchange-mcp-server) (10-exchange MCP server)

## Licence

MIT
