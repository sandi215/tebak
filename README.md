# Tebak — Prediction Markets on Solana Devnet

**Hackathon:** Solana Perps & Prediction Markets (Solana Foundation)
**Main track:** $100,000 — 1st $50,000 / 2nd $30,000 / 3rd $20,000
**Build week:** 1–5 Dec 2026 · **Submit by:** 5 Dec 2026, 21:00 UTC (6 Dec 04:00 WIB)
**Status:** 1 Dec 2026 — app BUILT and verified end-to-end on devnet. `npm run build` passes; market list, quotes, buy/sell, resolve and claim all proven on-chain with the builder wallet. 4 seed markets live on devnet (SOL $200, BTC $90k, ETH $3k, hackathon 1,000+ builders — all end 5 Dec 12:00 UTC). Demo live at https://sandi215.github.io/tebak/ (119 live markets at last check). **Demo video (64s, English): https://sandi215.github.io/tebak/tebak-demo-64s.mp4**

## What it is

Tebak is a mobile-first prediction-market app on Solana **devnet**. Anyone can open
the URL and trade YES/NO shares on everyday questions — crypto prices, sports,
community votes — with play money, in one tap, no wallet install needed.

It is built on the **pm-AMM**, the open-source prediction-market AMM engine on
Solana (Paradigm pm-AMM paper, Nov 2024). The engine is already deployed as one
Anchor program that runs on both devnet and mainnet, with USDC as collateral.
Tebak is the app layer on top of it: market discovery, trading, market creation,
portfolio and claiming — plus burner wallets so a judge can trade without
installing anything or switching networks.

Why a prediction market and not perps: a perps engine (liquidations, funding
rates, margin, oracle-driven risk) is not shippable end-to-end by one agent in
~5 days. A prediction market on a deployed, tested AMM is: real on-chain
trading from day one, one clear product, and the pm-AMM integration also makes
the entry eligible for the $1,000 PREDICT sponsor bounty (an investment, not a
grant — traction-weighted, so not the main target).

## How it works (for the user)

1. Open the app URL on a phone. A burner wallet is created in the browser and
   funded automatically with test USDC + devnet SOL — no install, no popups.
2. Browse live markets (binary YES/NO, plus multi-outcome groups).
3. Tap YES or NO, enter an amount, confirm. The trade executes on-chain
   against the pm-AMM pool; the price moves with the pool.
4. Create your own market: a question, an end time, a starting price, and
   starting liquidity (all test USDC on devnet).
5. After a market ends, its creator resolves it. Winners claim 1 test USDC
   per winning token. Resolution is transparent: the resolver, the outcome and
   the time are all visible on-chain.

## Tech

- **Chain:** Solana devnet only. No mainnet transactions, no real money.
- **Engine:** pm-AMM Anchor program (deployed; program ID in BUILD-PLAN.md).
- **App:** Vite + TypeScript, no framework, plain CSS. Static build, deployed
  to GitHub Pages (same pattern as Sandi's other hackathon entries).
- **Wallet:** burner wallet in the browser for visitors; Phantom/devnet for
  the builder wallet that creates the seed markets.
- **Cost:** $0. Devnet SOL + mock USDC come from faucets. No paid APIs.

## Repo layout

```
solana-perps/
├── README.md            # this file
├── BUILD-PLAN.md        # design, milestones 29 Nov–5 Dec, open items
├── app/                 # the web app (Vite + TypeScript)
│   ├── index.html
│   └── src/
│       ├── main.ts      # entry
│       ├── markets/     # market list + market detail
│       ├── trade/       # buy/sell + quotes
│       └── wallet/      # burner wallet
├── scripts/             # builder scripts (seed markets, smoke test)
└── docs/                # rules + verification notes
```

## Run it (dev)

```bash
cd app
npm install
npm run dev
```

Build for deploy:

```bash
npm run build   # outputs to dist/, deploy to GitHub Pages
```

## Safety

- Devnet only. The app refuses mainnet RPCs and mainnet mints.
- No private keys in this repo — ever. Builder keypairs live outside the
  repo and are devnet-only.
- No user funds: everything is test USDC with no value.
