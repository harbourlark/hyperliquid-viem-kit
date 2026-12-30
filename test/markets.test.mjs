import assert from 'node:assert/strict';
import test from 'node:test';
import { RestClient, WebsocketClient } from '@siebly/hyperliquid-api';
import { createPublicClient, createWalletClient, custom } from 'viem';
import {
  createEphemeralAgentAccount,
  createHyperliquidClientFromViem,
  getCrossLayerAccountOverview,
  getHyperliquidMarketSnapshots,
  prepareOrSubmitLimitOrder,
  prepareOrSubmitMarketOrder,
  streamHyperliquidMarket,
  verifyViemEip712Signer,
} from '../dist/index.js';

const master = '0x2222222222222222222222222222222222222222';

const metadata = {
  allPerpMetas: [
    { universe: [{ name: 'BTC', szDecimals: 5 }, { name: 'kPEPE', szDecimals: 0 }] },
    { universe: [{ name: 'xyz:AAPL', szDecimals: 3 }] },
  ],
  spotMeta: {
    tokens: [{ name: 'USDC', index: 0 }, { name: 'HYPE', index: 1 }],
    universe: [{ name: '@107', index: 107, tokens: [1, 0] }],
  },
  perpDexs: [null, { name: 'xyz' }],
};

function fakeClient(role = { role: 'missing' }) {
  const requests = [];
  const customFetchFn = async (_url, init) => {
    const body = JSON.parse(init.body);
    requests.push(body);
    let data;
    if (body.type in metadata) data = metadata[body.type];
    else if (body.type === 'userRole') data = typeof role === 'function' ? role() : role;
    else if (body.type === 'l2Book') {
      data = { coin: body.coin, time: 1, levels: [[{ px: '99', sz: '2', n: 1 }], [{ px: '101', sz: '2', n: 1 }]] };
    } else if (body.type === 'candleSnapshot') data = [];
    else if (body.type === 'predictedFundings') {
      data = [['kPEPE', [['HlPerp', { fundingRate: '0.0001', nextFundingTime: 1 }]]]];
    } else if (body.type === 'clearinghouseState') {
      data = { assetPositions: [], marginSummary: { accountValue: body.dex || 'default', totalMarginUsed: '0' }, withdrawable: '0' };
    } else if (body.type === 'spotClearinghouseState') data = { balances: [] };
    else if (body.type === 'openOrders') {
      data = body.dex === 'xyz' ? [{ coin: 'xyz:AAPL', oid: 1 }] : [];
    } else throw new Error('Unexpected request: ' + body.type);
    return new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return { requests, customFetchFn };
}

test('market snapshots resolve mixed-case, HIP-3 and spot aliases and merge duplicates', async () => {
  const fake = fakeClient();
  const client = new RestClient({ customFetchFn: fake.customFetchFn });
  const snaps = await getHyperliquidMarketSnapshots({
    coins: ['kpepe', 'kPEPE', 'XYZ:aapl', 'HYPE/USDC', '@107'],
    client,
  });
  assert.deepEqual(snaps.map((s) => s.coin), ['kPEPE', 'xyz:AAPL', '@107']);
  assert.equal(snaps[0].predictedFunding.fundingRate, '0.0001');
  assert.equal(snaps[2].predictedFunding, null);
  assert.equal(fake.requests.filter((r) => r.type === 'allPerpMetas').length, 1);
  await assert.rejects(
    () => getHyperliquidMarketSnapshots({ coins: ['NOT_A_MARKET'], client }),
    /Unknown Hyperliquid asset/,
  );
});

test('an API wallet reads its master account unless another account is specified', async () => {
  const { account } = createEphemeralAgentAccount();
  const fake = fakeClient({ role: 'agent', data: { user: master } });
  const client = createHyperliquidClientFromViem(account, {
    testnet: true,
    customFetchFn: fake.customFetchFn,
  });

  const [limit, market] = await Promise.all([
    prepareOrSubmitLimitOrder({ clientOrSigner: client, coin: 'xyz:aapl', side: 'buy', price: '100', size: '1' }),
    prepareOrSubmitMarketOrder({ clientOrSigner: client, coin: 'kpepe', side: 'sell', size: '10' }),
  ]);
  assert.equal(limit.walletAddress, master);
  assert.equal(market.walletAddress, master);
  assert.equal(limit.request.symbol, 'xyz:AAPL');
  assert.equal(market.request.symbol, 'kPEPE');
  assert.equal(limit.dryRun, true);
  assert.equal(fake.requests.filter((r) => r.type === 'userRole').length, 1);

  await client.getOpenOrders();
  assert.equal(fake.requests.at(-1).user, master);

  const other = '0x3333333333333333333333333333333333333333';
  await client.getOpenOrders({ user: other });
  assert.equal(fake.requests.at(-1).user, other);

  const explicitFake = fakeClient({ role: 'agent', data: { user: master } });
  const explicit = createHyperliquidClientFromViem(account, {
    accountAddress: other,
    customFetchFn: explicitFake.customFetchFn,
  });
  assert.equal(await explicit.getAccountAddress(), other);
  assert.equal(explicitFake.requests.length, 0);

  const vault = createHyperliquidClientFromViem(account, {
    vaultAddress: other,
    customFetchFn: explicitFake.customFetchFn,
  });
  assert.equal(await vault.getAccountAddress(), other);
});

test('a fresh wallet resolves to its master account after API wallet approval', async () => {
  const { account } = createEphemeralAgentAccount();
  let role = { role: 'missing' };
  const fake = fakeClient(() => role);
  const client = createHyperliquidClientFromViem(account, { customFetchFn: fake.customFetchFn });
  assert.equal(await client.getAccountAddress(), account.address.toLowerCase());
  role = { role: 'agent', data: { user: master } };
  assert.equal(await client.getAccountAddress(), master);
});

test('account overview includes requested HIP-3 positions and orders', async () => {
  const fake = fakeClient();
  const client = new RestClient({ customFetchFn: fake.customFetchFn });
  const publicClient = createPublicClient({
    transport: custom({
      async request({ method }) {
        if (method === 'eth_getBalance') return '0x0';
        if (method === 'eth_call') return '0x' + '0'.repeat(64);
        if (method === 'eth_chainId') return '0xa4b1';
        throw new Error('Unexpected RPC method: ' + method);
      },
    }),
  });
  const overview = await getCrossLayerAccountOverview({
    address: master,
    hip3Dexs: ['XYZ', 'xyz'],
    publicClient,
    hyperliquidClient: client,
  });
  assert.deepEqual(Object.keys(overview.hyperliquid.hip3), ['xyz']);
  assert.equal(overview.hyperliquid.hip3.xyz.openOrders[0].coin, 'xyz:AAPL');
  assert.equal(overview.hyperliquid.openOrderCount, 0);

  await assert.rejects(
    () => getCrossLayerAccountOverview({ address: master, hip3Dexs: ['unknown'], publicClient, hyperliquidClient: client }),
    /Unknown Hyperliquid HIP-3 DEX/,
  );
});

test('streams subscribe to canonical markets and forward spot and trade events', async (t) => {
  const assets = {
    'hype/usdc': { assetId: 10107, canonicalName: '@107', kind: 'spot' },
    'xyz:aapl': { assetId: 110000, canonicalName: 'xyz:AAPL', kind: 'hip3' },
  };
  let subscribed;
  let instance;
  let closed = 0;
  t.mock.method(WebsocketClient.prototype, 'resolveAsset', async (name) => {
    const asset = assets[name.toLowerCase()];
    if (!asset) throw new RangeError('Unknown Hyperliquid asset');
    return asset;
  });
  t.mock.method(WebsocketClient.prototype, 'subscribe', async function (subscriptions) {
    subscribed = subscriptions;
    instance = this;
  });
  t.mock.method(WebsocketClient.prototype, 'close', function () {
    closed += 1;
  });

  const contexts = [];
  const trades = [];
  const fills = [];
  const spot = await streamHyperliquidMarket({
    coin: 'HYPE/USDC',
    userAddress: master,
    onAssetContext: (event) => contexts.push(event),
    onTrades: (event) => trades.push(event),
    onUserFills: (event) => fills.push(event),
  });
  assert.equal(spot.coin, '@107');
  assert.deepEqual(subscribed.slice(0, 3), [
    { type: 'l2Book', coin: '@107' },
    { type: 'activeAssetCtx', coin: '@107' },
    { type: 'trades', coin: '@107' },
  ]);
  assert.ok(subscribed.some((s) => s.type === 'userFills' && s.user === master));
  instance.emit('message', { channel: 'activeSpotAssetCtx', data: { coin: '@107', ctx: {} }, wsKey: 'public' });
  instance.emit('message', { channel: 'trades', data: [], wsKey: 'public' });
  instance.emit('message', { channel: 'userFills', data: { user: master, fills: [], isSnapshot: true }, wsKey: 'public' });
  assert.equal(contexts.length, 1);
  assert.equal(trades.length, 1);
  assert.equal(fills.length, 1);
  spot.close();

  await streamHyperliquidMarket({ coin: 'xyz:aapl', userAddress: master });
  assert.deepEqual(subscribed.filter((s) => s.user), [
    { type: 'openOrders', user: master, dex: 'xyz' },
    { type: 'clearinghouseState', user: master, dex: 'xyz' },
  ]);

  const before = closed;
  await assert.rejects(() => streamHyperliquidMarket({ coin: 'unknown' }), /Unknown Hyperliquid asset/);
  assert.equal(closed, before + 1);
  await assert.rejects(
    () => streamHyperliquidMarket({ coin: 'BTC', onUserFills: () => {} }),
    /requires userAddress/,
  );
});

test('browser wallet clients created with an address sign and verify EIP-712 data', async () => {
  const { account } = createEphemeralAgentAccount();
  const provider = {
    async request({ method, params }) {
      if (method === 'eth_accounts') return [account.address];
      if (method === 'eth_chainId') return '0xa4b1';
      if (method === 'eth_signTypedData_v4') {
        const typed = JSON.parse(params[1]);
        const { EIP712Domain, ...types } = typed.types;
        return account.signTypedData({
          domain: typed.domain,
          types,
          primaryType: typed.primaryType,
          message: typed.message,
        });
      }
      throw new Error('Unexpected wallet method: ' + method);
    },
  };
  const walletClient = createWalletClient({
    account: account.address,
    transport: custom(provider),
  });
  const result = await verifyViemEip712Signer(walletClient);
  assert.equal(result.valid, true);
});
