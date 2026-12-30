# Hyperliquid SDK with a Privy server wallet

This Node.js example turns a [Privy](https://docs.privy.io/recipes/hyperliquid-guide) server wallet into a viem account and passes it to `@siebly/hyperliquid-api` as the signer. Privy holds the wallet's private key and signs the order. See the [Hyperliquid SDK docs](https://docs.siebly.com/hyperliquid/) for other SDK methods.

## Setup

Use Node.js 22 or newer. From the root of this repository:

```bash
cd examples/privy-server-wallet
npm ci
```

Set the app ID and secret from your [Privy dashboard](https://dashboard.privy.io):

```bash
export PRIVY_APP_ID="your-app-id"
export PRIVY_APP_SECRET="your-app-secret"
```

Keep the app secret on the server and out of source control.

## Usage

```bash
npm run typecheck
npm start
```

The script creates a new Privy Ethereum wallet and prints its ID and address. It then reads the BTC order book and the wallet's open orders, and signs and submits a BTC limit buy order on Hyperliquid testnet. The order is for 0.001 BTC at about 10% below the best bid. The wallet needs testnet funds to place the order.

To reuse a wallet on later runs, set its ID before starting:

```bash
export PRIVY_WALLET_ID="your-wallet-id"
npm start
```

Hyperliquid testnet uses free test funds. It is a place to verify that your API integration and order signing work as expected without using real money.
