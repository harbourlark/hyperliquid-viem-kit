import { isAddress } from 'viem';
import { getHyperliquidAccountHistory, getHyperliquidPortfolioHistory } from '../index.js';

async function main(): Promise<void> {
  const address = process.argv[2] ?? '0xdfc24b077bc1425ad1dea75bcb6f8158e10df303';
  if (!isAddress(address)) throw new Error(`Invalid EVM address: ${address}`);
  const testnet = process.argv.includes('--testnet');
  const [history, portfolio] = await Promise.all([
    getHyperliquidAccountHistory({ address, testnet }),
    getHyperliquidPortfolioHistory({ address, testnet }),
  ]);
  console.log('Account:', history.address);
  console.log('Events:', history.counts);
  console.table(history.markets);
  for (const event of history.events.slice(-10)) {
    console.log(new Date(event.time).toISOString(), event.kind, JSON.stringify(event.data));
  }
  console.log('Weekly PnL change:', portfolio.pnlChange);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
