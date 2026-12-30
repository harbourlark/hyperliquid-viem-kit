import { getHyperliquidMarketSnapshots, streamHyperliquidMarket } from '../index.js';

async function main(): Promise<void> {
  const coins = process.argv.slice(2);
  if (coins.length === 0) coins.push('BTC', 'kPEPE', 'xyz:AAPL', 'HYPE/USDC');

  const snapshots = await getHyperliquidMarketSnapshots({ coins });
  console.table(
    snapshots.map((snap) => ({
      coin: snap.coin,
      bid: snap.bestBid,
      ask: snap.bestAsk,
      mid: snap.midPrice,
      spreadBps: snap.spreadBps,
      predictedFunding: snap.predictedFunding?.fundingRate ?? 'n/a',
    })),
  );

  const first = snapshots[0]!;
  let tradesPrinted = 0;
  const stream = await streamHyperliquidMarket({
    coin: first.coin,
    onAssetContext: (event) => {
      const ctx = event.ctx;
      if ('funding' in ctx) {
        console.log(event.coin, 'mark', ctx.markPx, 'funding', ctx.funding);
      } else {
        console.log(event.coin, 'spot mark', ctx.markPx);
      }
    },
    onTrades: (trades) => {
      for (const trade of trades.slice(0, 3)) {
        if (tradesPrinted >= 6) return;
        tradesPrinted += 1;
        console.log(trade.coin, 'trade', trade.px, trade.sz);
      }
    },
    onError: (error) => console.error(error),
  });
  setTimeout(() => stream.close(), 10_000);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
