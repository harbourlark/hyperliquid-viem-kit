import assert from 'node:assert/strict';
import test from 'node:test';
import { RestClient } from '@siebly/hyperliquid-api';
import {
  createEphemeralAgentAccount,
  createHyperliquidClientFromViem,
  createViemSigner,
  evaluateOrderGuards,
  getCrossLayerAccountOverview,
  getHyperliquidMarketSnapshots,
  prepareOrSubmitLimitOrder,
  prepareOrSubmitMarketOrder,
  streamHyperliquidMarket,
  verifyViemEip712Signer,
} from '../dist/index.js';

function createMockRestClient(overrides = {}) {
  const client = new RestClient({ testnet: true });
  client.resolveAsset = async (name) => ({ assetId: 0, canonicalName: String(name).toUpperCase(), kind: 'perp' });
  client.getAccountAddress = async () => '0x1111111111111111111111111111111111111111';
  client.getOrderBook = async ({ coin }) => ({
    coin,
    time: Date.now(),
    levels: [
      [{ px: '99950', sz: '2', n: 1 }],
      [{ px: '100050', sz: '2', n: 1 }],
    ],
  });
  client.getCandles = async () => [
    { t: 1, T: 2, s: 'BTC', i: '1h', o: '99900', c: '100000', h: '100100', l: '99800', v: '10', n: 5 },
  ];
  client.getPredictedFundingRates = async () => [
    ['BTC', [['HlPerp', { fundingRate: '0.0001', nextFundingTime: Date.now() + 3600_000 }]]],
    ['ETH', [['HlPerp', { fundingRate: '0.0002', nextFundingTime: Date.now() + 3600_000 }]]],
  ];
  Object.assign(client, overrides);
  return client;
}

test('verifyViemEip712Signer verifies a fresh viem ephemeral LocalAccount', async () => {
  const { account } = createEphemeralAgentAccount();
  const result = await verifyViemEip712Signer(account);
  assert.equal(result.valid, true);
  assert.equal(result.expectedAddress.toLowerCase(), account.address.toLowerCase());
  assert.equal(result.recoveredAddress.toLowerCase(), account.address.toLowerCase());
  assert.equal(result.chainId, 1337);
});

test('createViemSigner supports walletClient + account pair and normalises bigint chainId', async () => {
  const { account } = createEphemeralAgentAccount();
  let capturedDomain = null;
  const mockWalletClient = {
    async signTypedData(params) {
      capturedDomain = params.domain;
      return account.signTypedData({
        domain: params.domain,
        types: params.types,
        primaryType: params.primaryType,
        message: params.message,
      });
    },
  };
  const signer = createViemSigner({ walletClient: mockWalletClient, account });
  const sig = await signer.signTypedData(
    {
      name: 'Exchange',
      version: '1',
      chainId: 1337n,
      verifyingContract: '0x0000000000000000000000000000000000000000',
    },
    { Agent: [{ name: 'source', type: 'string' }] },
    { source: 'a' },
  );
  assert.ok(sig.startsWith('0x'));
  assert.equal(capturedDomain.chainId, 1337);
});

test('createHyperliquidClientFromViem falls back to the signer address for a fresh wallet', async () => {
  const { account } = createEphemeralAgentAccount();
  const client = createHyperliquidClientFromViem(account, { customFetchFn: async () => new Response(JSON.stringify({ role: 'missing' })) });
  const addr = await client.getAccountAddress();
  assert.equal(addr.toLowerCase(), account.address.toLowerCase());
});

test('evaluateOrderGuards computes notional and deviation bps within bounds', () => {
  const res = evaluateOrderGuards({
    referencePrice: 99000,
    liveMidPrice: 100000,
    size: 0.005,
    maxNotionalUsd: 1000,
    maxPriceDeviationBps: 500,
  });
  assert.equal(res.notionalUsd, 495);
  assert.equal(res.deviationBps, 100);
});

test('evaluateOrderGuards throws on notional breach, deviation breach, or invalid numbers', () => {
  assert.throws(
    () => evaluateOrderGuards({ referencePrice: 100000, liveMidPrice: 100000, size: 0.1, maxNotionalUsd: 500 }),
    /exceeds maxNotionalUsd/,
  );
  assert.throws(
    () => evaluateOrderGuards({ referencePrice: 80000, liveMidPrice: 100000, size: 0.001, maxPriceDeviationBps: 500 }),
    /from live mid/,
  );
  assert.throws(
    () => evaluateOrderGuards({ referencePrice: 0, liveMidPrice: 100000, size: 0.001 }),
    /Invalid referencePrice/,
  );
});

test('prepareOrSubmitLimitOrder defaults to dryRun and builds SubmitLimitOrderRequest', async () => {
  const mockClient = createMockRestClient();
  const res = await prepareOrSubmitLimitOrder({
    clientOrSigner: mockClient,
    coin: 'btc',
    side: 'buy',
    price: '99500',
    size: '0.002',
    postOnly: true,
    maxNotionalUsd: 500,
  });
  assert.equal(res.dryRun, true);
  assert.equal(res.liveMidPrice, 100000);
  assert.equal(res.notionalUsd, 199);
  assert.equal(res.deviationBps, 50);
  assert.deepEqual(res.request, {
    symbol: 'BTC',
    side: 'buy',
    price: '99500',
    size: '0.002',
    postOnly: true,
  });
});

test('prepareOrSubmitMarketOrder defaults to dryRun and enforces slippage and notional guards', async () => {
  const mockClient = createMockRestClient();
  const res = await prepareOrSubmitMarketOrder({
    clientOrSigner: mockClient,
    coin: 'btc',
    side: 'sell',
    size: '0.003',
    maxSlippage: 0.01,
    reduceOnly: true,
    maxNotionalUsd: 500,
  });
  assert.equal(res.dryRun, true);
  assert.equal(res.estimatedNotionalUsd, 300);
  assert.deepEqual(res.request, {
    symbol: 'BTC',
    side: 'sell',
    size: '0.003',
    maxSlippage: 0.01,
    reduceOnly: true,
  });

  await assert.rejects(
    () =>
      prepareOrSubmitMarketOrder({
        clientOrSigner: mockClient,
        coin: 'BTC',
        side: 'buy',
        size: '0.001',
        maxSlippage: 0.3,
      }),
    /Invalid maxSlippage guard/,
  );
});

test('getHyperliquidMarketSnapshots deduplicates coins and fetches predicted funding once', async () => {
  let fundingCalls = 0;
  const mockClient = createMockRestClient({
    getPredictedFundingRates: async () => {
      fundingCalls += 1;
      return [
        ['BTC', [['HlPerp', { fundingRate: '0.0001', nextFundingTime: Date.now() + 3600_000 }]]],
        ['ETH', [['HlPerp', { fundingRate: '0.0002', nextFundingTime: Date.now() + 3600_000 }]]],
      ];
    },
  });

  const snaps = await getHyperliquidMarketSnapshots({
    coins: ['btc', 'ETH', 'BTC', '  '],
    client: mockClient,
  });
  assert.equal(fundingCalls, 1);
  assert.equal(snaps.length, 2);
  assert.equal(snaps[0].coin, 'BTC');
  assert.equal(snaps[1].coin, 'ETH');
  assert.equal(snaps[0].predictedFunding.fundingRate, '0.0001');

  await assert.rejects(
    () => getHyperliquidMarketSnapshots({ coins: [' ', ''], client: mockClient }),
    /at least one non-empty symbol/,
  );
});

test('getCrossLayerAccountOverview rejects invalid EVM and USDC addresses', async () => {
  const mockClient = createMockRestClient();
  await assert.rejects(
    () => getCrossLayerAccountOverview({ address: 'not-an-address', hyperliquidClient: mockClient }),
    /Invalid EVM address/,
  );
  await assert.rejects(
    () =>
      getCrossLayerAccountOverview({
        address: '0x1111111111111111111111111111111111111111',
        usdcAddress: '0xbad',
        hyperliquidClient: mockClient,
      }),
    /Invalid USDC contract address/,
  );
});

test('streamHyperliquidMarket rejects blank coin and invalid userAddress', async () => {
  await assert.rejects(
    () => streamHyperliquidMarket({ coin: '   ' }),
    /must not be empty/,
  );
  await assert.rejects(
    () => streamHyperliquidMarket({ coin: 'BTC', userAddress: '0x123' }),
    /Invalid EVM userAddress/,
  );
});
