# hyperliquid-viem-kit

[![CI](https://github.com/harbourlark/hyperliquid-viem-kit/actions/workflows/ci.yml/badge.svg)](https://github.com/harbourlark/hyperliquid-viem-kit/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/hyperliquid-viem-kit.svg)](https://www.npmjs.com/package/hyperliquid-viem-kit)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-blue.svg)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20-339933.svg)](https://nodejs.org/)
[![Licence: MIT](https://img.shields.io/badge/Licence-MIT-yellow.svg)](./LICENSE)

hyperliquid-viem-kit connects [viem](https://viem.sh/) wallets to the Siebly Hyperliquid SDK, [`@siebly/hyperliquid-api`](https://github.com/sieblyio/hyperliquid-api). It reads Hyperliquid perpetuals, HIP-3 markets and spot pairs, combines Arbitrum and Hyperliquid account data, and prepares orders with notional and price limits.

`createHyperliquidClientFromViem` returns the SDK's `RestClient`, so every method in the [Hyperliquid SDK documentation](https://docs.siebly.com/hyperliquid/) remains available. `@siebly/hyperliquid-api` 1.2.0 also accepts viem accounts and wallet clients directly; this package adds the market, account and order helpers below, and supports wallet clients whose account is supplied separately.

## Quick start

Requires Node.js 20 or later and [`@siebly/hyperliquid-api`](https://www.npmjs.com/package/@siebly/hyperliquid-api) 1.2.0. Use viem 2.57.11 or 2.57.17 and later; viem 2.57.12 to 2.57.16 reject some Hyperliquid EIP-712 signing types.

```bash
npm install hyperliquid-viem-kit @siebly/hyperliquid-api@^1.2.0 viem@^2.57.17
```

Use this snippet in an ESM TypeScript project with top-level `await`. Public market data does not need a wallet or API key.

```ts
import { getHyperliquidMarketSnapshots } from 'hyperliquid-viem-kit';

const snapshots = await getHyperliquidMarketSnapshots({
  coins: ['BTC', 'kPEPE', 'xyz:AAPL', 'HYPE/USDC'],
  candleInterval: '1h',
});

for (const snap of snapshots) {
  console.log(snap.coin, snap.midPrice, snap.spreadBps);
}
```

Markets are resolved through the SDK's `resolveAsset` method, which caches metadata for five minutes by default. The returned `coin` is Hyperliquid's own identifier: `HYPE/USDC` becomes `@107`, while `kPEPE` and `xyz:AAPL` keep their letter case.

To run the examples from a clone:

```bash
git clone https://github.com/harbourlark/hyperliquid-viem-kit.git
cd hyperliquid-viem-kit
npm ci
npm run build
node dist/examples/markets.js BTC kPEPE xyz:AAPL HYPE/USDC
node dist/examples/order-preview.js
```

`markets.js` prints an order book table, then streams market context and trades for the first market for ten seconds. `order-preview.js` prepares a limit order and a market order on Hyperliquid testnet without sending either. It generates a temporary wallet unless `HYPERLIQUID_AGENT_KEY` is set. You can also set `HYPERLIQUID_ACCOUNT_ADDRESS` to the master account's public address.

Run the offline tests with `npm test`. `npm run smoke` makes read-only requests to Arbitrum One and Hyperliquid mainnet, checks WebSocket delivery and prepares dry-run orders.

## Usage

### 1. Connect a viem API wallet

Approve a dedicated API wallet for your Hyperliquid account, then load its private key from the environment. Grant only the permissions the application needs, and use strict IP whitelists on any exchange API keys used alongside it.

```ts
import { isHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { createHyperliquidClientFromViem } from 'hyperliquid-viem-kit';

const key = process.env.HYPERLIQUID_AGENT_KEY;
if (!key || !isHex(key) || key.length !== 66) {
  throw new Error('Set HYPERLIQUID_AGENT_KEY to a 0x-prefixed private key');
}
const account = privateKeyToAccount(key);

const client = createHyperliquidClientFromViem(account, {
  testnet: true,
  // Optional: the master account that approved this API wallet.
  accountAddress: process.env.HYPERLIQUID_ACCOUNT_ADDRESS,
});

const orders = await client.getOpenOrders();
console.log(orders);
```

If `accountAddress` is omitted, the client looks up the signer with Hyperliquid's `userRole` request and uses the master account of an approved API wallet. Passing `accountAddress` saves that request. A wallet that Hyperliquid does not recognise is used as its own address, which allows order previews with a newly generated wallet. Remove `testnet: true` to use mainnet.

For a browser wallet, [src/examples/browser-wallet.ts](./src/examples/browser-wallet.ts) connects an EIP-1193 provider, the interface used by MetaMask and other browser wallets. If your `WalletClient` has no account, pass `{ walletClient, account }`, where `account` is a viem account object.

`verifyViemEip712Signer(account)` signs and recovers a local test message. It checks that the signature matches the wallet address; it does not check whether Hyperliquid has approved that wallet. Pass `{ source: 'b' }` as the second argument for a testnet message.

For a Privy server wallet, see the standalone [Privy server wallet example](./examples/privy-server-wallet/), which has its own dependencies.

### 2. Read Arbitrum and Hyperliquid account data

```ts
import { getCrossLayerAccountOverview } from 'hyperliquid-viem-kit';

const overview = await getCrossLayerAccountOverview({
  address: '0xdfc24b077bc1425ad1dea75bcb6f8158e10df303',
  hip3Dexs: ['xyz'],
});

console.log('Arbitrum USDC:', overview.arbitrum.usdcBalance);
console.log('Hyperliquid perp account value:', overview.hyperliquid.perpAccountValueUsd);
console.log('xyz HIP-3 orders:', overview.hyperliquid.hip3?.xyz?.openOrders);
```

This example reads a public vault address. Set `testnet: true` to read Arbitrum Sepolia and Hyperliquid testnet. USDC values are formatted with six decimals. If you set `usdcAddress`, choose another six-decimal token.

### 3. Read a single market

```ts
import { getHyperliquidMarketSnapshot } from 'hyperliquid-viem-kit';

const snapshot = await getHyperliquidMarketSnapshot({
  coin: 'kPEPE',
  candleInterval: '15m',
  candleLookbackMs: 6 * 60 * 60 * 1000,
});
console.log(snapshot.bestBid, snapshot.bestAsk, snapshot.candles.length);
```

`getHyperliquidMarketSnapshots` fetches several markets and requests predicted funding rates once. `predictedFunding` is `null` when that response has no Hyperliquid entry for the market, as with spot pairs and HIP-3 markets.

### 4. Preview limit and market orders

Pass the `client` created in section 1 to preview an order.

```ts
import {
  getHyperliquidMarketSnapshot,
  prepareOrSubmitLimitOrder,
  prepareOrSubmitMarketOrder,
} from 'hyperliquid-viem-kit';

const btc = await getHyperliquidMarketSnapshot({ coin: 'BTC', testnet: true });
if (btc.bestBid === null) throw new Error('BTC has no bids');

const limitPreview = await prepareOrSubmitLimitOrder({
  clientOrSigner: client,
  coin: 'BTC',
  side: 'buy',
  price: String(Math.floor(btc.bestBid * 0.98)),
  size: '0.001',
  postOnly: true,
  dryRun: true,
  maxNotionalUsd: 250,
  maxPriceDeviationBps: 500,
});

const marketPreview = await prepareOrSubmitMarketOrder({
  clientOrSigner: client,
  coin: 'ETH',
  side: 'buy',
  size: '0.01',
  maxSlippage: 0.005, // 50 bps
  dryRun: true,
  maxNotionalUsd: 250,
});

console.log(limitPreview.request, marketPreview.request);
```

Both functions reject orders above `maxNotionalUsd`, which defaults to 1,000 USD. Limit orders also fail if the price differs from the current midpoint by more than `maxPriceDeviationBps` (default 1,000 bps, or 10%). Limit order prices and sizes must meet the market's precision rules. Set `dryRun: false` only when you intend to submit the order.

### 5. Stream order books, trades and account fills

```ts
import { streamHyperliquidMarket } from 'hyperliquid-viem-kit';

const stream = await streamHyperliquidMarket({
  coin: 'xyz:AAPL',
  userAddress: '0xdfc24b077bc1425ad1dea75bcb6f8158e10df303',
  onOrderBook: (book) => {
    console.log('Best bid:', book.levels[0][0]?.px, 'Best ask:', book.levels[1][0]?.px);
  },
  onAssetContext: (event) => {
    console.log(event.coin, 'mark price:', event.ctx.markPx);
  },
  onTrades: (trades) => {
    console.log('Trades:', trades.length);
  },
  onUserFills: (event) => {
    console.log(event.isSnapshot ? 'Recent fills:' : 'New fills:', event.fills.length);
  },
  onError: (err) => console.error(err),
});

// Later:
stream.close();
```

Omit `userAddress` and `onUserFills` for a public market stream. For an API wallet, set `userAddress` to the master account's address. With a HIP-3 market, order and position subscriptions use that market's DEX. `stream.coin` contains the resolved market name.

### Read historical funding rates

```ts
import { getHyperliquidFundingHistory } from 'hyperliquid-viem-kit';

const funding = await getHyperliquidFundingHistory({
  coin: 'BTC',
  startTime: Date.now() - 30 * 24 * 60 * 60 * 1000,
});
console.log(funding.history.length, funding.totalFundingRate, funding.averageFundingRate);
```

`getHyperliquidFundingHistory()` reads public funding data for native and HIP-3 perpetuals, such as `xyz:TSLA`, without a wallet connection. It follows pagination and returns records in chronological order. The default range is the last seven days. Set `testnet: true` or pass an existing `client` to use another network. Rates are fractions: `0.0000125` means 0.00125%. If the default limit of 100 pages is reached before the range is complete, the function throws; increase `maxPages` or shorten the range.

### Read and export account history

```ts
import {
  exportHyperliquidAccountHistoryCsv,
  getHyperliquidAccountHistory,
  getHyperliquidPortfolioHistory,
} from 'hyperliquid-viem-kit';

const address = '0xdfc24b077bc1425ad1dea75bcb6f8158e10df303';
const controller = new AbortController();

const [history, portfolio] = await Promise.all([
  getHyperliquidAccountHistory({
    address,
    startTime: Date.now() - 7 * 24 * 60 * 60 * 1000,
    signal: controller.signal,
  }),
  getHyperliquidPortfolioHistory({ address, period: 'week', signal: controller.signal }),
]);

console.log(history.counts);
console.table(history.markets);
const csv = exportHyperliquidAccountHistoryCsv(history);
console.log(portfolio.accountValue, portfolio.pnl);
```

These functions are available from a source build of this repository and will be included in the next npm release.

`getHyperliquidAccountHistory()` reads public fills, funding payments, deposits, withdrawals and transfers through [`@siebly/hyperliquid-api`](https://siebly.com/sdk/hyperliquid/javascript/tutorial). It needs no wallet connection or signature. Each item in `events` contains the original SDK record in `data`; `kind` identifies it as `fill`, `funding` or `ledger`. Events are sorted from oldest to newest. The `markets` array contains buy and sell volume (price multiplied by size, in the market's quote currency), closed PnL and funding payments for each market. Positive funding payments were received by the account; negative payments were paid.

The default time range is the last seven days. Both `startTime` and `endTime` are inclusive Unix timestamps in milliseconds. Use `include: ['fill', 'funding']` to read selected event types. To restrict fills and funding payments to particular markets, pass `coins: ['BTC', 'xyz:TSLA', 'HYPE/USDC']`; this excludes ledger updates.

Approved API wallets are resolved to their master accounts, while subaccounts and vaults are read as given. Set `resolveApiWallet: false` to query the supplied address directly. As with the other helpers, `testnet: true` selects Testnet, or you can pass an existing SDK client. Aborting the optional `signal` stops further requests after the current request finishes.

Pagination includes the last timestamp of the previous response so that records sharing a timestamp are retained. Hyperliquid provides only the 10,000 most recent fills for an account. If an event type reaches the default limit of 100 pages, the function throws; increase `maxPages` or shorten the range.

`exportHyperliquidAccountHistoryCsv()` works in Node.js and browsers and includes the original record as JSON in the `data` column. `getHyperliquidPortfolioHistory()` returns account value and PnL samples for charts. Its `period` accepts `day`, `week`, `month`, `allTime` and the perpetual-only equivalents `perpDay`, `perpWeek`, `perpMonth` and `perpAllTime`. `maxPnlDrawdown` is the largest decrease from a previous peak in the PnL series.

After cloning the repository, run `npm install`, `npm run build` and `npm run example:history -- 0xdfc24b077bc1425ad1dea75bcb6f8158e10df303` to print recent activity.

## API Reference

| Export | Purpose |
| --- | --- |
| `createViemSigner(input)` | Wraps a `viem` `LocalAccount` or `WalletClient` into a `@siebly/hyperliquid-api` `HyperliquidSigner`. |
| `verifyViemEip712Signer(input, options?)` | Locally signs and recovers a Hyperliquid EIP-712 `Exchange`/`Agent` probe payload to verify signer wiring. |
| `createHyperliquidClientFromViem(input, options?, networkOptions?)` | Creates a `@siebly/hyperliquid-api` `RestClient` backed by a `viem` signer and resolves API wallets to their master accounts. |
| `createEphemeralAgentAccount()` | Generates a fresh `viem` `LocalAccount` for dedicated Hyperliquid API/agent wallet setups. |
| `getCrossLayerAccountOverview(options)` | Reads Arbitrum ETH/USDC balances via `viem` alongside Hyperliquid L1 margin, positions, orders, and spot balances. |
| `getHyperliquidMarketSnapshot(options)` | Fetches L2 order book depth, spread in bps, OHLCV candles, and predicted funding rate for one coin. |
| `getHyperliquidFundingHistory(options)` | Reads paginated historical funding rates for a native or HIP-3 perpetual market and summarises the returned rates. |
| `getHyperliquidAccountHistory(options)` | Reads and paginates a public account's fills, funding payments and ledger updates, with totals by market. |
| `exportHyperliquidAccountHistoryCsv(history)` | Converts account history to CSV for Node.js or browser downloads. |
| `getHyperliquidPortfolioHistory(options)` | Reads account value and PnL samples and calculates PnL change and maximum PnL drawdown. |
| `getHyperliquidMarketSnapshots(options)` | Fetches multiple coins in parallel while calling `getPredictedFundingRates()` once. |
| `evaluateOrderGuards(input)` | Pure guardrail validator for order USD notional and mid-price deviation in bps. |
| `prepareOrSubmitLimitOrder(options)` | Validates price, size, notional cap, and distance from live mid price before building or submitting a limit order (defaults to `dryRun: true`). |
| `prepareOrSubmitMarketOrder(options)` | Validates size, estimated USD notional cap, and `maxSlippage` bounds before building or submitting a market order (defaults to `dryRun: true`). |
| `streamHyperliquidMarket(options)` | Streams `l2Book` and perpetual or spot asset context, with optional `trades` and wallet-scoped `openOrders`, `clearinghouseState` and `userFills` events. |

## Security and key hygiene

- Always use a **dedicated Hyperliquid API/agent wallet** (which can place and cancel orders but cannot withdraw funds) rather than your main hot wallet private key.
- Never commit private keys, mnemonics, or `.env` files to source control.
- When integrating centralised exchange API keys alongside Hyperliquid in multi-venue backends, enforce **strict IP whitelists** and grant **only the minimum API key permissions** required for the capabilities your service actually uses (read-only keys for market data and monitoring; never enable withdrawal permissions on trading keys).
- Leave `dryRun: true` enabled during local development and CI checks.

## Troubleshooting

- **`Invalid EVM address`**: `address` or `userAddress` must be a 42-character hexadecimal address starting with `0x`. If it contains mixed-case letters, its checksum must be valid.
- **`Unknown Hyperliquid asset`**: Use a name from Hyperliquid metadata, such as `BTC`, `kPEPE`, `xyz:AAPL` or `HYPE/USDC`. For a newly listed market, call `client.refreshAssetMetadata()`.
- **`Unknown Hyperliquid HIP-3 DEX`**: Call `client.getPerpDexs()` to list the available DEX names.
- **`Order notional exceeds maxNotionalUsd guard` / `Order price is ... bps from live mid`**: Check the current midpoint and reduce the order size or change the price.
- **`Invalid maxSlippage guard`**: `maxSlippage` must be greater than `0` and at most `0.25` (25%).
- **Account queries return an empty wallet**: For an unapproved API wallet, approve it first or set `accountAddress` to the master account.
- **Arbitrum RPC rate limits**: Pass `arbitrumRpcUrl` or a preconfigured `publicClient` to `getCrossLayerAccountOverview`.

## Built with the Siebly TypeScript SDK ecosystem

Powered by [`@siebly/hyperliquid-api`](https://github.com/sieblyio/hyperliquid-api) from [Siebly](https://siebly.io/) ([siebly.com](https://siebly.com/) | [Documentation](https://docs.siebly.com/) | [Hyperliquid SDK Docs](https://docs.siebly.com/hyperliquid/)).

All 10 active Siebly TypeScript/JavaScript crypto exchange SDKs:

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

Setup instructions for other runtimes are in the [TypeScript guide](https://docs.siebly.com/hyperliquid/environments/typescript.html) and [React with Vite guide](https://docs.siebly.com/hyperliquid/environments/react.html). The [Hyperliquid JavaScript tutorial](https://siebly.com/sdk/hyperliquid/javascript/tutorial) covers the SDK without this package.

Related projects:
- [harbourlark/hyperliquid-api-mcp](https://github.com/harbourlark/hyperliquid-api-mcp) (Hyperliquid MCP server)
- [harbourlark/hyperliquid-cli](https://github.com/harbourlark/hyperliquid-cli) (Hyperliquid terminal CLI)
- [harbourlark/hyperliquid-ws-stream](https://github.com/harbourlark/hyperliquid-ws-stream) (Hyperliquid WebSocket streaming helper)
- [harbourlark/tradingview-hyperliquid-webhook](https://github.com/harbourlark/tradingview-hyperliquid-webhook) (TradingView webhook server for Hyperliquid)
- [harbourlark/crypto-exchange-mcp-server](https://github.com/harbourlark/crypto-exchange-mcp-server) (10-exchange MCP server)

## Licence

MIT
