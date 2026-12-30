import { isAddress, isHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
  createEphemeralAgentAccount,
  createHyperliquidClientFromViem,
  prepareOrSubmitLimitOrder,
  prepareOrSubmitMarketOrder,
} from '../index.js';

async function main(): Promise<void> {
  const key = process.env.HYPERLIQUID_AGENT_KEY;
  if (key && (!isHex(key) || key.length !== 66)) {
    throw new Error('HYPERLIQUID_AGENT_KEY must be a 0x-prefixed 32-byte hex private key');
  }
  const account = key && isHex(key) ? privateKeyToAccount(key) : createEphemeralAgentAccount().account;
  const accountAddress = process.env.HYPERLIQUID_ACCOUNT_ADDRESS;
  if (accountAddress !== undefined && !isAddress(accountAddress)) throw new Error('HYPERLIQUID_ACCOUNT_ADDRESS must be a valid EVM address');

  const client = createHyperliquidClientFromViem(account, {
    testnet: true,
    ...(accountAddress && isAddress(accountAddress) ? { accountAddress } : {}),
  });

  const mids = await client.getAllMids();
  const eth = Number(mids.ETH);
  if (!Number.isFinite(eth) || eth <= 0) throw new Error('ETH mid price is unavailable on testnet');

  const limit = await prepareOrSubmitLimitOrder({
    clientOrSigner: client,
    coin: 'ETH',
    side: 'buy',
    price: String(Math.floor(eth * 0.98)),
    size: '0.01',
    postOnly: true,
    dryRun: true,
    maxNotionalUsd: 100,
  });
  const market = await prepareOrSubmitMarketOrder({
    clientOrSigner: client,
    coin: 'ETH',
    side: 'buy',
    size: '0.01',
    maxSlippage: 0.005,
    dryRun: true,
    maxNotionalUsd: 100,
  });

  console.log('Account:', limit.walletAddress);
  console.log('Limit order preview:', limit.request);
  console.log('Market order preview:', market.request);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
