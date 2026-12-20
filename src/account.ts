import {
  RestClient,
  type OpenOrder,
  type PerpAccountSummaryResponse,
  type SpotBalancesResponse,
} from '@siebly/hyperliquid-api';
import {
  createPublicClient,
  isAddress,
  erc20Abi,
  formatEther,
  formatUnits,
  http,
  type Address,
  type PublicClient,
} from 'viem';
import { arbitrum, arbitrumSepolia } from 'viem/chains';

/** Native USDC contract on Arbitrum One. */
export const ARBITRUM_USDC_ADDRESS: Address = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831';

/** Circle testnet USDC contract on Arbitrum Sepolia. */
export const ARBITRUM_SEPOLIA_USDC_ADDRESS: Address = '0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d';

export interface CrossLayerAccountOptions {
  address: Address;
  testnet?: boolean;
  /** Optional custom Arbitrum RPC URL; defaults to viem's built-in chain RPC. */
  arbitrumRpcUrl?: string;
  /** Optional preconfigured viem PublicClient for Arbitrum reads. */
  publicClient?: PublicClient;
  /** Optional preconfigured @siebly/hyperliquid-api RestClient. */
  hyperliquidClient?: RestClient;
  /** Optional ERC-20 token address to query instead of default Arbitrum USDC. */
  usdcAddress?: Address;
}

export interface ArbitrumBalanceSummary {
  chainId: number;
  chainName: string;
  ethBalance: string;
  usdcBalance: string;
  usdcAddress: Address;
}

export interface CrossLayerAccountOverview {
  address: Address;
  network: 'mainnet' | 'testnet';
  arbitrum: ArbitrumBalanceSummary;
  hyperliquid: {
    perpAccountValueUsd: string;
    perpWithdrawableUsd: string;
    totalMarginUsedUsd: string;
    openPositionCount: number;
    openOrderCount: number;
    spotBalanceCount: number;
    perp: PerpAccountSummaryResponse;
    spot: SpotBalancesResponse;
    openOrders: OpenOrder[];
  };
  fetchedAt: string;
}

/**
 * Fetches a unified snapshot combining Arbitrum ETH/USDC balances (via viem)
 * and Hyperliquid L1 perpetuals, spot balances, and open orders
 * (via @siebly/hyperliquid-api).
 */
export async function getCrossLayerAccountOverview(
  options: CrossLayerAccountOptions,
): Promise<CrossLayerAccountOverview> {
  if (!isAddress(options.address)) {
    throw new Error(`Invalid EVM address: ${options.address}`);
  }
  if (options.usdcAddress !== undefined && !isAddress(options.usdcAddress)) {
    throw new Error(`Invalid USDC contract address: ${options.usdcAddress}`);
  }
  const testnet = options.testnet ?? false;
  const chain = testnet ? arbitrumSepolia : arbitrum;
  const usdcAddress =
    options.usdcAddress ?? (testnet ? ARBITRUM_SEPOLIA_USDC_ADDRESS : ARBITRUM_USDC_ADDRESS);

  const publicClient =
    options.publicClient ??
    createPublicClient({
      chain,
      transport: http(options.arbitrumRpcUrl),
    });

  const hlClient = options.hyperliquidClient ?? new RestClient({ testnet });

  const [ethRaw, usdcRaw, balances, openOrders] = await Promise.all([
    publicClient.getBalance({ address: options.address }),
    publicClient.readContract({
      address: usdcAddress,
      abi: erc20Abi,
      functionName: 'balanceOf',
      args: [options.address],
    }),
    hlClient.getBalances({ user: options.address }),
    hlClient.getOpenOrders({ user: options.address }),
  ]);

  const activePositions = balances.perp.assetPositions.filter(
    (entry) => Number.parseFloat(entry.position.szi) !== 0,
  );
  const nonZeroSpot = balances.spot.balances.filter(
    (entry) => Number.parseFloat(entry.total) !== 0,
  );

  return {
    address: options.address,
    network: testnet ? 'testnet' : 'mainnet',
    arbitrum: {
      chainId: chain.id,
      chainName: chain.name,
      ethBalance: formatEther(ethRaw),
      usdcBalance: formatUnits(usdcRaw, 6),
      usdcAddress,
    },
    hyperliquid: {
      perpAccountValueUsd: balances.perp.marginSummary.accountValue,
      perpWithdrawableUsd: balances.perp.withdrawable,
      totalMarginUsedUsd: balances.perp.marginSummary.totalMarginUsed,
      openPositionCount: activePositions.length,
      openOrderCount: openOrders.length,
      spotBalanceCount: nonZeroSpot.length,
      perp: balances.perp,
      spot: balances.spot,
      openOrders,
    },
    fetchedAt: new Date().toISOString(),
  };
}
