# Changelog

## 0.1.1 (2026-12-20)

- Added strict EVM address validation (`isAddress`) in `getCrossLayerAccountOverview` and `streamHyperliquidMarket`.
- Hardened `getHyperliquidMarketSnapshot` and `prepareOrSubmitLimitOrder` to reject blank coin symbols, malformed numeric strings, and invalid guardrail/lookback parameters.
- Added `exports`, `author`, `prepublishOnly`, and expanded keywords in `package.json`.
- Expanded `README.md` with architecture diagram, full API reference, security guidance, troubleshooting, and all 10 active Siebly SDKs; added `SECURITY.md`, `CONTRIBUTING.md`, and `CHANGELOG.md`.
- Extended live mainnet smoke test (`npm run smoke`) with 4 validation and guardrail rejection checks.

## 0.1.0 (2026-12-20)

- Initial release: `viem` EIP-712 signer adapter for `@siebly/hyperliquid-api`, cross-layer Arbitrum + Hyperliquid L1 account overview, market snapshot helper, guarded limit order helper, and live WebSocket streamer.
