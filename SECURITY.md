# Security Policy

## Reporting a vulnerability

If you discover a security issue in `hyperliquid-viem-kit`, please open a private security advisory on GitHub or report it responsibly via the repository issue tracker without publishing live private keys or exploit payloads.

## Wallet and API key hygiene

- Always use a dedicated Hyperliquid API/agent wallet for automated signing; never pass a main hot wallet private key into server processes.
- Keep `dryRun: true` on `prepareOrSubmitLimitOrder` until notional and price-deviation guardrails are verified on testnet.
- For any centralised exchange API keys used alongside this toolkit, configure strict IP whitelists and grant only the minimum API key permissions required.
