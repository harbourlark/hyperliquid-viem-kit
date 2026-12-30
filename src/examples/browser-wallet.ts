import { createWalletClient, custom, type EIP1193Provider } from 'viem';
import { arbitrum } from 'viem/chains';
import { createHyperliquidClientFromViem } from '../index.js';

export async function connectBrowserWallet(provider: EIP1193Provider) {
  const wallet = createWalletClient({
    chain: arbitrum,
    transport: custom(provider),
  });
  const [address] = await wallet.requestAddresses();
  if (!address) throw new Error('No wallet account selected');

  const connected = createWalletClient({
    account: address,
    chain: arbitrum,
    transport: custom(provider),
  });
  return createHyperliquidClientFromViem(connected);
}
