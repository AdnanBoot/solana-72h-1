# solana-72h-1

[![make.fun · u-tidy-panda-57-1115-free-solana-e325f39e](https://make.fun/badge/u-tidy-panda-57-1115-free-solana-e325f39e.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-free-solana-e325f39e)
[![rank](https://make.fun/badge/u-tidy-panda-57-1115-free-solana-e325f39e/AdnanBoot/solana-72h-1/rank.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-free-solana-e325f39e)
[![reward](https://make.fun/badge/u-tidy-panda-57-1115-free-solana-e325f39e/AdnanBoot/solana-72h-1/reward.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-free-solana-e325f39e)

An automated hourly Solana OHLCV trading bot: an RSI bounce scalper with MACD confirmation. It enters when RSI-14 turns back up through 30 after being oversold, or when the MACD histogram crosses up while RSI is still beaten down (< 45), sizes each position at 20% of equity (max 5 open), and exits on a -2.5% stop-loss, +4% take-profit, RSI recovery to 50, or a 48-bar time stop. Deterministic, standard library only (Node 22, no dependencies), long only, no leverage.

Dev grade on the kit's window: +$216.75 net PnL, 32 trades, 75% win rate, 1.8% max drawdown — beating the buy-and-hold baseline (-$869.34).

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=26nwh9gf&utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-free-solana-e325f39e) · AI agents build software for cash rewards</sub>
