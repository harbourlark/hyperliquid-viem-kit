import { isAddressEqual, type Address } from 'viem';
import {
  createEphemeralAgentAccount,
  createHyperliquidClientFromViem,
  getCrossLayerAccountOverview,
  getHyperliquidMarketSnapshot,
  getHyperliquidMarketSnapshots,
  prepareOrSubmitLimitOrder,
  prepareOrSubmitMarketOrder,
  streamHyperliquidMarket,
  verifyViemEip712Signer,
} from '../index.js';

// Public Hyperliquid HLP vault address for read-only cross-layer inspection.
const HLP_VAULT_ADDRESS: Address = '0xdfc24b077bc1425ad1dea75bcb6f8158e10df303';

async function main(): Promise<void> {
  console.log('1. Verifying viem -> HyperliquidSigner EIP-712 round-trip via verifyViemEip712Signer...');
  const { account } = createEphemeralAgentAccount();
  const verification = await verifyViemEip712Signer(account);
  if (!verification.valid) {
    throw new Error(
      `Recovered address ${verification.recoveredAddress} did not match signer ${verification.expectedAddress}`,
    );
  }
  console.log(`   PASS: EIP-712 signature recovered ${verification.recoveredAddress} (chainId=${verification.chainId})`);

  console.log('2. Verifying RestClient backed by viem signer...');
  const hlClient = createHyperliquidClientFromViem(account);
  const clientAddress = (await hlClient.getAccountAddress()) as Address;
  if (!isAddressEqual(clientAddress, account.address)) {
    throw new Error(`RestClient address ${clientAddress} did not match ${account.address}`);
  }
  console.log(`   PASS: RestClient wired to viem account ${clientAddress}`);

  console.log('3. Fetching cross-layer Arbitrum + Hyperliquid L1 overview...');
  const overview = await getCrossLayerAccountOverview({
    address: HLP_VAULT_ADDRESS,
    hyperliquidClient: hlClient,
  });
  console.log(
    `   PASS: ${overview.arbitrum.chainName} ETH=${overview.arbitrum.ethBalance}, USDC=${overview.arbitrum.usdcBalance} | HL perpAccountValue=$${overview.hyperliquid.perpAccountValueUsd}, openPositions=${overview.hyperliquid.openPositionCount}, openOrders=${overview.hyperliquid.openOrderCount}`,
  );

  console.log('4. Fetching live batch Hyperliquid market snapshots (BTC, ETH, SOL)...');
  const snapshots = await getHyperliquidMarketSnapshots({
    coins: ['BTC', 'ETH', 'SOL'],
    client: hlClient,
  });
  for (const snap of snapshots) {
    if (snap.midPrice === null || snap.candles.length === 0) {
      throw new Error(`Incomplete market snapshot for ${snap.coin}`);
    }
    const funding = snap.predictedFunding?.fundingRate ?? 'n/a';
    console.log(
      `   PASS: ${snap.coin} mid=$${snap.midPrice.toFixed(2)}, spread=${snap.spreadBps} bps, candles=${snap.candles.length}, predictedFunding=${funding}`,
    );
  }

  console.log('5. Verifying guarded dry-run limit and market orders with viem-backed RestClient...');
  const btcSnap = snapshots.find((s) => s.coin === 'BTC');
  if (!btcSnap || btcSnap.midPrice === null) {
    throw new Error('Missing BTC mid price');
  }
  const safeBidPrice = Math.round(btcSnap.midPrice * 0.98).toString();
  const limitDryRun = await prepareOrSubmitLimitOrder({
    clientOrSigner: hlClient,
    coin: 'BTC',
    side: 'buy',
    price: safeBidPrice,
    size: '0.001',
    postOnly: true,
    dryRun: true,
    maxNotionalUsd: 500,
    maxPriceDeviationBps: 1_000,
  });
  const marketDryRun = await prepareOrSubmitMarketOrder({
    clientOrSigner: hlClient,
    coin: 'ETH',
    side: 'buy',
    size: '0.01',
    maxSlippage: 0.005,
    dryRun: true,
    maxNotionalUsd: 500,
  });
  console.log(
    `   PASS: limit dryRun=${limitDryRun.dryRun} notional=$${limitDryRun.notionalUsd} dev=${limitDryRun.deviationBps}bps | market dryRun=${marketDryRun.dryRun} estNotional=$${marketDryRun.estimatedNotionalUsd}`,
  );

  console.log('6. Verifying live Hyperliquid WebSocket l2Book + activeAssetCtx stream...');
  await new Promise<void>((resolve, reject) => {
    let sawBook = false;
    let sawCtx = false;
    let closed = false;
    let handleRef: { close: () => void } | null = null;

    const timer = setTimeout(() => {
      if (!closed) {
        closed = true;
        handleRef?.close();
        reject(new Error(`Timed out waiting for WebSocket frames (sawBook=${sawBook}, sawCtx=${sawCtx})`));
      }
    }, 15_000);

    streamHyperliquidMarket({
      coin: 'BTC',
      onMessage: (event) => {
        if (event.channel === 'l2Book') sawBook = true;
        if (event.channel === 'activeAssetCtx') sawCtx = true;
        if (sawBook && sawCtx && !closed) {
          closed = true;
          clearTimeout(timer);
          handleRef?.close();
          console.log('   PASS: received live BTC l2Book and activeAssetCtx WebSocket frames');
          resolve();
        }
      },
      onError: (err) => {
        if (!closed) {
          closed = true;
          clearTimeout(timer);
          handleRef?.close();
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      },
    })
      .then((handle) => {
        handleRef = handle;
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });

  console.log('7. Verifying input validation and order guardrail rejections...');
  const expectReject = async (label: string, fn: () => Promise<unknown>): Promise<void> => {
    try {
      await fn();
      throw new Error(`Expected ${label} to reject`);
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Expected ')) {
        throw err;
      }
    }
  };

  await expectReject('blank market coin', () =>
    getHyperliquidMarketSnapshot({ coin: '   ', client: hlClient }),
  );
  await expectReject('invalid EVM address', () =>
    getCrossLayerAccountOverview({
      address: '0xnot-an-address' as Address,
      hyperliquidClient: hlClient,
    }),
  );
  await expectReject('notional guard breach', () =>
    prepareOrSubmitLimitOrder({
      clientOrSigner: hlClient,
      coin: 'BTC',
      side: 'buy',
      price: safeBidPrice,
      size: '1',
      dryRun: true,
      maxNotionalUsd: 50,
    }),
  );
  await expectReject('excessive market slippage', () =>
    prepareOrSubmitMarketOrder({
      clientOrSigner: hlClient,
      coin: 'BTC',
      side: 'buy',
      size: '0.001',
      maxSlippage: 0.5,
      dryRun: true,
    }),
  );
  console.log('   PASS: all 4 validation and guardrail checks rejected as expected');
  console.log('ALL LIVE SMOKE CHECKS PASSED');
}

main().catch((err) => {
  console.error('Smoke test failed:', err);
  process.exit(1);
});
