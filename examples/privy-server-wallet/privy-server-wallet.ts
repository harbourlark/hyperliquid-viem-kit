import { PrivyClient } from '@privy-io/node';
import { createViemAccount } from '@privy-io/node/viem';

import { RestClient } from '@siebly/hyperliquid-api';

/**
 * Use a Privy server wallet with the Siebly Hyperliquid SDK.
 *
 * This follows the same wallet setup as Privy's Hyperliquid quickstart:
 * create a Privy client, create (or look up) an Ethereum server wallet, and
 * turn it into a viem account with createViemAccount. The account is then
 * passed to the SDK as `signer`, so the private key stays in Privy.
 *
 * npm install @siebly/hyperliquid-api @privy-io/node viem
 *
 * Set PRIVY_APP_ID and PRIVY_APP_SECRET. Optionally set PRIVY_WALLET_ID to
 * reuse an existing wallet instead of creating a new one.
 *
 * The example runs on testnet, which is useful for checking API integration
 * before pointing the same code at mainnet.
 */
const appId = process.env.PRIVY_APP_ID;
const appSecret = process.env.PRIVY_APP_SECRET;
if (!appId || !appSecret) {
  throw new Error('Set PRIVY_APP_ID and PRIVY_APP_SECRET.');
}

// Initialise the Privy client
const privy = new PrivyClient({ appId, appSecret });

// Create a wallet, or reuse one you created earlier
const wallet = process.env.PRIVY_WALLET_ID
  ? await privy.wallets().get(process.env.PRIVY_WALLET_ID)
  : await privy.wallets().create({ chain_type: 'ethereum' });

// Create a viem account for the Privy wallet
const account = createViemAccount(privy, {
  walletId: wallet.id,
  address: wallet.address as `0x${string}`,
});

// Initialise the Siebly Hyperliquid SDK with the Privy account as signer
const client = new RestClient({
  signer: account,
  testnet: true,
});

async function main() {
  console.log('Privy wallet ID:', wallet.id);
  console.log('Privy wallet address:', account.address);

  // Public market data needs no signature
  const book = await client.getOrderBook({ coin: 'BTC' });
  const bestBid = book?.levels[0]?.[0];
  if (!bestBid) {
    throw new Error('No BTC bids available.');
  }
  console.log('BTC best bid:', bestBid);
  console.log('BTC best ask:', book?.levels[1]?.[0]);

  // Account reads
  // Pass the wallet address so the read works before the wallet has any Hyperliquid history
  console.log('open orders:', await client.getOpenOrders({ user: account.address }));

  // A signed trading action. Privy signs the EIP-712 payload for the wallet.
  // The wallet needs testnet funds. The bid rests about 10% below the market.
  const order = await client.submitLimitOrder({
    symbol: 'BTC',
    side: 'buy',
    price: String(Math.floor(Number(bestBid.px) * 0.9)),
    size: '0.001',
    timeInForce: 'GTC',
  });
  console.log('order:', JSON.stringify(order, null, 2));
}

main().catch((error) => {
  console.error('request failed:', error);
  process.exitCode = 1;
});
