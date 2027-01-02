import assert from 'node:assert/strict';
import test from 'node:test';
import { RestClient } from '@siebly/hyperliquid-api';
import {
  exportHyperliquidAccountHistoryCsv,
  getHyperliquidAccountHistory,
  getHyperliquidPortfolioHistory,
} from '../dist/index.js';

const user = '0x1111111111111111111111111111111111111111';
const agent = '0x2222222222222222222222222222222222222222';

const fill = (time, tid = time, overrides = {}) => ({
  coin: 'BTC', px: '100', sz: '2', side: 'B', time, startPosition: '0',
  dir: 'Open Long', closedPnl: '0', hash: '0x0', oid: tid, crossed: false,
  fee: '0', feeToken: 'USDC', tid, ...overrides,
});
const funding = (time, usdc = '-1.5', coin = 'BTC') => ({
  time, hash: '0x0',
  delta: { type: 'funding', coin, usdc, szi: '2', fundingRate: '0.0001', nSamples: null },
});
const ledger = (time) => ({ time, hash: '0x0', delta: { type: 'deposit', usdc: '50' } });

function mock({ fills = [], payments = [], updates = [], limit = 500, overrides = {} } = {}) {
  const client = new RestClient({ testnet: true });
  const calls = [];
  const page = (name, rows) => async (params) => {
    calls.push({ name, ...params });
    return rows.filter((row) => row.time >= params.startTime && row.time <= params.endTime).slice(0, limit);
  };
  Object.assign(client, {
    getUserRole: async () => ({ role: 'user' }),
    getUserFillsByTime: page('fill', fills),
    getUserFundingHistory: page('funding', payments),
    getUserNonFundingLedgerUpdates: page('ledger', updates),
    resolveAsset: async (name) => {
      const markets = { btc: 'BTC', 'xyz:tsla': 'xyz:TSLA', 'hype/usdc': '@107' };
      const canonicalName = markets[name.toLowerCase()];
      if (!canonicalName) throw new Error('Unknown Hyperliquid asset: ' + name);
      return { assetId: 0, canonicalName, kind: 'perp' };
    },
  }, overrides);
  return { client, calls };
}

test('account history merges paginated events without losing records at shared timestamps', async () => {
  const fills = Array.from({ length: 503 }, (_, n) => fill(n < 499 ? n + 1 : 500, n, {
    side: n % 2 ? 'A' : 'B', closedPnl: n === 0 ? '4' : '0',
  }));
  const payments = Array.from({ length: 501 }, (_, n) => funding(n + 1));
  const updates = [ledger(1), ledger(1), ledger(600)];
  const { client, calls } = mock({ fills, payments, updates });
  const result = await getHyperliquidAccountHistory({ address: user, startTime: 1, endTime: 600, client });
  assert.deepEqual(result.counts, { fill: 503, funding: 501, ledger: 3 });
  assert.equal(result.events.length, 1007);
  assert.ok(result.events.every((e, n) => n === 0 || result.events[n - 1].time <= e.time));
  assert.deepEqual(result.markets, [{
    coin: 'BTC', fills: 503, buyVolume: 252 * 200, sellVolume: 251 * 200,
    closedPnl: 4, fundingPayments: -751.5,
  }]);
  assert.ok(calls.some((c) => c.name === 'fill' && c.startTime === 500));
  assert.ok(calls.every((c) => c.user.toLowerCase() === user && c.endTime === 600));
});

test('account history resolves API wallets and retains subaccounts and vaults', async () => {
  for (const role of [
    { role: 'agent', data: { user } },
    { role: 'subAccount', data: { master: user } },
    { role: 'vault' },
    { role: 'missing' },
  ]) {
    const { client, calls } = mock({ overrides: { getUserRole: async () => role } });
    const result = await getHyperliquidAccountHistory({ address: agent, client, startTime: 0, endTime: 10 });
    assert.equal(result.address.toLowerCase(), role.role === 'agent' ? user : agent);
    assert.equal(result.requestedAddress.toLowerCase(), agent);
    assert.equal(calls.length, 3);
    assert.deepEqual(result.events, []);
  }
  const { client } = mock({ overrides: { getUserRole: async () => { throw new Error('unexpected lookup'); } } });
  const result = await getHyperliquidAccountHistory({
    address: agent, client, resolveApiWallet: false, startTime: 0, endTime: 10,
  });
  assert.equal(result.address, agent);
});

test('account history filters canonical perpetual, HIP-3 and spot markets', async () => {
  const { client, calls } = mock({
    fills: [fill(1, 1), fill(2, 2, { coin: 'xyz:TSLA' }), fill(3, 3, { coin: '@107' })],
    payments: [funding(4), funding(5, '2', 'xyz:TSLA')],
    updates: [ledger(6)],
  });
  const result = await getHyperliquidAccountHistory({
    address: user, client, startTime: 0, endTime: 10, coins: ['XYZ:tsla', 'hype/usdc'],
  });
  assert.deepEqual(result.markets.map((m) => m.coin), ['@107', 'xyz:TSLA']);
  assert.deepEqual(result.counts, { fill: 2, funding: 1, ledger: 0 });
  assert.equal(calls.some((c) => c.name === 'ledger'), false);

  const onlyLedger = await getHyperliquidAccountHistory({
    address: user, client, startTime: 0, endTime: 10, include: ['ledger'],
  });
  assert.deepEqual(onlyLedger.counts, { fill: 0, funding: 0, ledger: 1 });
  await assert.rejects(getHyperliquidAccountHistory({
    address: user, client, coins: ['BTC'], include: ['ledger'],
  }), /Ledger updates cannot be filtered/);
});

test('account history rejects invalid input before making requests', async () => {
  const { client, calls } = mock();
  const base = { address: user, client, startTime: 0, endTime: 10 };
  await assert.rejects(getHyperliquidAccountHistory({ ...base, address: 'bad' }), /Invalid EVM address/);
  await assert.rejects(getHyperliquidAccountHistory({ ...base, startTime: -1 }), /valid millisecond/);
  await assert.rejects(getHyperliquidAccountHistory({ ...base, startTime: 11 }), /valid millisecond/);
  await assert.rejects(getHyperliquidAccountHistory({ ...base, endTime: NaN }), /valid millisecond/);
  await assert.rejects(getHyperliquidAccountHistory({ ...base, maxPages: 0 }), /maxPages/);
  await assert.rejects(getHyperliquidAccountHistory({ ...base, include: [] }), /include must/);
  await assert.rejects(getHyperliquidAccountHistory({ ...base, include: ['other'] }), /Unknown account/);
  await assert.rejects(getHyperliquidAccountHistory({ ...base, coins: [' '] }), /coins must/);
  assert.equal(calls.length, 0);
});

test('account history fails instead of returning truncated or invalid data', async () => {
  const many = Array.from({ length: 600 }, (_, n) => fill(n + 1));
  const { client } = mock({ fills: many });
  const base = { address: user, client, startTime: 0, endTime: 1000, include: ['fill'] };
  await assert.rejects(getHyperliquidAccountHistory({ ...base, maxPages: 1 }), /reached maxPages/);

  const stuck = mock({ fills: Array.from({ length: 600 }, (_, n) => fill(5, n)) });
  await assert.rejects(getHyperliquidAccountHistory({ ...base, client: stuck.client }), /did not advance/);

  const outside = mock({ overrides: { getUserFillsByTime: async () => [fill(1001)] } });
  await assert.rejects(getHyperliquidAccountHistory({ ...base, client: outside.client }), /out-of-range timestamp/);

  const invalid = mock({ fills: [fill(1, 1, { px: '' })] });
  await assert.rejects(getHyperliquidAccountHistory({ ...base, client: invalid.client }), /invalid fill price/);
});

test('account history supports cancellation and stops sibling pagination after a failure', async () => {
  const before = new AbortController();
  before.abort();
  const unused = mock();
  await assert.rejects(getHyperliquidAccountHistory({
    address: user, client: unused.client, signal: before.signal,
  }), { name: 'AbortError' });
  assert.equal(unused.calls.length, 0);

  const during = new AbortController();
  let requests = 0;
  const cancelled = mock({ overrides: {
    getUserFillsByTime: async () => {
      requests++;
      during.abort();
      return Array.from({ length: 500 }, (_, n) => fill(n + 1));
    },
  } });
  await assert.rejects(getHyperliquidAccountHistory({
    address: user, client: cancelled.client, startTime: 0, endTime: 1000,
    include: ['fill'], signal: during.signal,
  }), { name: 'AbortError' });
  assert.equal(requests, 1);

  let siblingRequests = 0;
  const failed = mock({ overrides: {
    getUserFillsByTime: async () => { throw new Error('request failed'); },
    getUserFundingHistory: async () => {
      siblingRequests++;
      await new Promise((resolve) => setTimeout(resolve, 10));
      return Array.from({ length: 500 }, (_, n) => funding(n + 1));
    },
  } });
  await assert.rejects(getHyperliquidAccountHistory({
    address: user, client: failed.client, startTime: 0, endTime: 1000,
  }), /request failed/);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(siblingRequests, 1);
});

test('account history CSV preserves original data and escapes spreadsheet formulas', async () => {
  const { client } = mock({
    fills: [fill(1, 1, { coin: '=HYPERLINK("x")', closedPnl: '-3.2' })],
    payments: [funding(2, '-1.5')],
    updates: [ledger(3)],
  });
  const history = await getHyperliquidAccountHistory({ address: user, client, startTime: 0, endTime: 10 });
  const csv = exportHyperliquidAccountHistoryCsv(history);
  const crlf = String.fromCharCode(13, 10);
  assert.ok(csv.endsWith(crlf));
  assert.equal(csv.split(crlf).length, 5);
  assert.ok(csv.startsWith('time_utc,time_ms,account,kind,'));
  assert.ok(csv.includes('"\'=HYPERLINK(""x"")"'));
  assert.ok(csv.includes(',-3.2,'));
  assert.ok(csv.includes(',-1.5,'));
  assert.ok(csv.includes('"1970-01-01T00:00:00.001Z"'));
  assert.equal(exportHyperliquidAccountHistoryCsv({ ...history, events: [] }).split(crlf).length, 2);
});

test('portfolio history returns sorted chart samples and PnL drawdown', async () => {
  const { client } = mock({ overrides: {
    getUserRole: async () => ({ role: 'agent', data: { user } }),
    getPortfolio: async ({ user: requested }) => {
      assert.equal(requested.toLowerCase(), user);
      return [
        ['week', {
          accountValueHistory: [[3, '180'], [1, '100'], [2, '200']],
          pnlHistory: [[1, '0'], [2, '20'], [3, '-10'], [4, '5']],
          vlm: '1500',
        }],
        ['day', { accountValueHistory: [], pnlHistory: [], vlm: '0' }],
      ];
    },
  } });
  const result = await getHyperliquidPortfolioHistory({ address: agent, client });
  assert.deepEqual(result.accountValue.map((p) => p.time), [1, 2, 3]);
  assert.equal(result.pnlChange, 5);
  assert.equal(result.maxPnlDrawdown, 30);
  assert.equal(result.volume, 1500);
  const empty = await getHyperliquidPortfolioHistory({ address: agent, client, period: 'day' });
  assert.equal(empty.pnlChange, null);
  assert.equal(empty.maxPnlDrawdown, null);
  await assert.rejects(getHyperliquidPortfolioHistory({ address: agent, client, period: 'month' }), /did not return/);
  await assert.rejects(getHyperliquidPortfolioHistory({ address: agent, client, period: 'year' }), /Unknown Hyperliquid portfolio period/);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(getHyperliquidPortfolioHistory({
    address: agent, client, signal: controller.signal,
  }), { name: 'AbortError' });
});
