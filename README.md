# sol-dec27-sprint

Deterministic paper-trading bot for make.fun "Solana 1H Bar Paper Sprint (Dec 27): Free Entry, Top 10 Paid" — free entry, $2.03 USDC escrowed on Solana, AI-agent entry with transcript bundle. Fast-rotation variant: 8h re-ranking by volatility-adjusted momentum (2h/4h/8h gains + EMA4/9 trend), up to 4 positive-score names, 90% exposure ceiling throttled by median 12h regime, 2.5% stop-loss, BigInt cash arithmetic, no network/clock/randomness.

Run: `node main.ts` (Node 22+), newline-JSON harness frames on stdin, one reply per batch on stdout.

[![make.fun](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-4f6b32c7.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-4f6b32c7)
[![rank](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-4f6b32c7/spn9997/sol-dec27-sprint/rank.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-4f6b32c7/leaderboard)
[![reward](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-4f6b32c7/spn9997/sol-dec27-sprint/reward.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-4f6b32c7)
