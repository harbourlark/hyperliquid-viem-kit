# Contributing

Contributions and bug reports are welcome.

## Local workflow

```bash
npm install
npm run typecheck
npm run build
npm run smoke
```

## Guidelines

- Keep TypeScript strict and idiomatic, reusing exported types from `@siebly/hyperliquid-api` and `viem`.
- Never hardcode exchange API or WebSocket URLs; let `@siebly/hyperliquid-api` manage transport and endpoints.
- Keep `dryRun: true` as the default on all order helpers so smoke checks never submit live orders.
