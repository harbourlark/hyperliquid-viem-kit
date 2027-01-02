# Changelog

## Unreleased

- Added `getHyperliquidAccountHistory()` and `exportHyperliquidAccountHistoryCsv()` for paginated fills, funding payments and ledger updates, and `getHyperliquidPortfolioHistory()` for account value and PnL samples.

- Added `getHyperliquidFundingHistory()` for paginated historical funding rates and summaries on native and HIP-3 perpetuals.

- Resolved mixed-case, HIP-3 and spot market names through @siebly/hyperliquid-api 1.2.0 across snapshots, orders and streams.
- Resolved approved API wallets to their master accounts when no account address is configured.
- Added optional HIP-3 account data and WebSocket callbacks for asset context, trades and user fills.
- Added runnable market and testnet order preview examples, plus a browser wallet example.

## 0.2.0 (2026-12-21)

- Added `verifyViemEip712Signer` to verify any `viem` `LocalAccount` or `WalletClient` locally against Hyperliquid's EIP-712 `Exchange`/`Agent` signing domain before sending live requests.
- Added `getHyperliquidMarketSnapshots` for parallel multi-coin L2 order books, OHLCV candles, and predicted funding rates with a single shared `getPredictedFundingRates()` call and coin deduplication.
- Added pure `evaluateOrderGuards` helper and dry-run-first `prepareOrSubmitMarketOrder` with live mid-price notional cap and slippage bounds (`maxSlippage`).
- Added a 10-test `node:test` unit suite (`test/kit.test.mjs`) wired into `npm test`, `prepublishOnly`, and GitHub Actions CI.
- Updated live mainnet smoke checks (`npm run smoke`) to cover `verifyViemEip712Signer`, `getHyperliquidMarketSnapshots`, and `prepareOrSubmitMarketOrder`.

## 0.1.1 (2026-12-20)

- Added strict EVM address validation (`isAddress`) in `getCrossLayerAccountOverview` and `streamHyperliquidMarket`.
- Hardened `getHyperliquidMarketSnapshot` and `prepareOrSubmitLimitOrder` to reject blank coin symbols, malformed numeric strings, and invalid guardrail/lookback parameters.
- Added `exports`, `author`, `prepublishOnly`, and expanded keywords in `package.json`.
- Expanded `README.md` with architecture diagram, full API reference, security guidance, troubleshooting, and all 10 active Siebly SDKs; added `SECURITY.md`, `CONTRIBUTING.md`, and `CHANGELOG.md`.
- Extended live mainnet smoke test (`npm run smoke`) with 4 validation and guardrail rejection checks.

## 0.1.0 (2026-12-20)

- Initial release: `viem` EIP-712 signer adapter for `@siebly/hyperliquid-api`, cross-layer Arbitrum + Hyperliquid L1 account overview, market snapshot helper, guarded limit order helper, and live WebSocket streamer.
