# Tebak — BUILD PLAN (Solana Perps & Prediction Markets Hackathon)

**Kickoff:** 29 Nov 2026 (early — original plan was 1 Dec cron kickoff)
**Submit:** 5 Dec 2026 · **Hard deadline:** 5 Dec 21:00 UTC = 6 Dec 04:00 WIB
**Owner:** Sandi (@sandixhunter, registered 26 Nov, 826 registered then; 921 at
last check 29 Nov) · **Builder:** agent (Yua)

## 1. Verified rules (live sources, checked 29 Nov 2026)

- **Official page:** https://hackathons.solana.com/hackathons/perps-and-prediction-markets
  — status SCHEDULED, launches Dec 1, 2026; 0 submissions at check time.
- **Prize pool:** $101,000 total = $100,000 main track + $1,000 sponsor bounties.
  Main track (Solana Foundation, judged across every submission):
  1st $50,000 / 2nd $30,000 / 3rd $20,000.
- **Deadline:** submissions close **Dec 5, 21:00 UTC (Dec 6, 04:00 WIB)** —
  corroborated by KuCoin's Solana DeFi deadlines list and web3voyager's
  December hackathon roundup. (The hackathon page also says "one week" and its
  "How it works" page says 14 days — submit 5 Dec to be safe on every reading.)
- **Sponsor bounties:**
  - PREDICT pm-AMM "Best use of the pm-AMM" — $1,000 **investment** (not a
    grant) + support to raise up to $25,000 on Backable. Requires the pm-AMM
    as a *core* part of the product (not a side feature or mock), working code
    + public repo + short demo. Judged mostly on **traction** (real users,
    trades, volume, fees) — with no user base this is near-unreachable, so it
    is a bonus, not the target.
  - OrbitFlare free RPC: Developer plan ($49/mo) free for one week from the
    hackathon start. Claim: sign up at orbitflare.com once the hackathon
    starts, join their Discord, open a support ticket with account email +
    hackathon name. No card required. (Optional — public devnet RPC works for
    the build; claim on 1 Dec if the public endpoint rate-limits.)
- **What to ship (per the pm-AMM builder guidance):** a working app anyone can
  open and use on devnet, ideally with burner wallets so the jury can trade in
  one tap, plus its public repo. A demo video is a bonus, not a substitute.
  (The main-track submission form opens at launch on Dec 1 — confirm the exact
  fields then: expected repo URL, live demo URL, pitch video ≤3 min, technical
  video ≤5 min, team, max 3 sponsor tracks; all optional per earlier notes.)

## 2. Product design — "Tebak"

**One sentence:** a mobile-first prediction market on Solana devnet where anyone
can trade YES/NO on everyday questions with play money, in one tap.

**Engine (not built by us):** the pm-AMM — one deployed Anchor program
(program ID `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`, same on devnet and
mainnet), USDC collateral, binary + multi-outcome markets, 2% swap fee on the
USDC leg, 1 winning token = 1 USDC at settlement. On devnet it uses mock USDC
with a faucet. 266 tests (Rust unit, TS integration, Python reference oracle).
Source is MIT-licensed on GitHub (sparkfun-labs/pm-amm).

**Why this wins the scope argument:** perps need a liquidation + funding-rate +
margin engine — not shippable end-to-end in ~5 days. A prediction market on a
deployed, tested AMM is real on-chain trading from day one, with a clear story:
"prediction markets need liquidity; order books don't fit outcome tokens; the
pm-AMM is the AMM designed for them — and here is a usable app on top of it."

**Features (tight scope, in build order):**
1. **Browse markets** — live binary markets from the pm-AMM program, with
   current YES price, time left, volume; expired/resolved markets filtered out.
2. **Trade** — buy YES/NO with mock USDC, exact quotes with the 2% fee, 1%
   slippage protection, sell back any time before resolution.
3. **Burner wallet** — each visitor gets a browser wallet funded automatically
   (test USDC + devnet SOL), trades in one tap, no wallet install, no network
   switching. This is what makes the entry judgeable.
4. **Create a market** — question (1–64 bytes), duration (≥5 min), starting
   price, starting liquidity; from the builder wallet.
5. **Portfolio + claim** — positions per market, claim 1 test USDC per winning
   token after resolution.
6. **Resolution** — market creator resolves after end time. Transparent by
   design: resolver address, outcome and time are on-chain and shown in the UI.
   (Honest limitation to state in the submission: resolution is manual/central
   per market creator — the pm-AMM itself has no oracle yet. A dispute window
   note is included in the UI copy; building a full oracle adapter is out of
   scope for this week.)
7. **Seed markets** — 6–8 live markets at launch so the app is not empty:
   crypto prices (e.g. SOL above $X by date), sports, community questions.
   All devnet, all play money.

**Tech:**
- Vite + TypeScript, no framework, plain CSS (fast, no build-step risk).
- Static build → GitHub Pages (Sandi's proven deploy pattern).
- Solana web3 + pm-AMM TypeScript SDK in the browser via the wallet-adapter
  pattern for the builder wallet and the burner-wallet kit for visitors.
- Public devnet RPC for the build; OrbitFlare free RPC from Dec 1 if needed.
- Phone-first layout: Sandi demos from his Android phone; judges open a link.

## 3. Milestones (29 Nov – 5 Dec)

| Day | Milestone | Status |
|-----|-----------|--------|
| 29 Nov | Verify hackathon live + rules + deadline; design; scaffold repo; BUILD-PLAN.md | DONE (this file) |
| 30 Nov | **SDK install + devnet smoke test** (needs parent go — see §5); burner wallet + market read working in the app shell | PENDING GO |
| 1 Dec | Hackathon launches. Claim OrbitFlare free RPC if needed. Seed markets live on devnet. Trading UI end-to-end (buy YES/NO). | — |
| 2 Dec | Create-market flow + portfolio + claim. | — |
| 3 Dec | Resolution flow, polish, mobile QA, edge cases (expired markets, slippage, empty states). | — |
| 4 Dec | Deploy to GitHub Pages; demo video (≤3 min, one full run: open app → funded burner → trade → position shows); README + submission packet. | — |
| 5 Dec | **SUBMIT** (repo + live demo URL + video). Buffer before the 21:00 UTC deadline. | — |

## 4. What's needed from Sandi

- **Nothing during the build.** No login, no wallet, no funds — devnet only.
- **Dec 1 (optional):** if the OrbitFlare RPC claim needs a Discord ticket from
  his account, that's his step; the build works without it.
- **Dec 4–5:** demo video upload to YouTube (public) from his phone, same as
  his other hackathon entries — only if the submission asks for a video link.
- **No mainnet, no real money, no paid APIs, ever in this project.**

## 5. Open item — on-chain smoke test (NEEDS PARENT GO)

The pm-AMM builder-kit page (predict-pm-amm.dev/hackathon.md) was fetched
during this kickoff and **did not pass a safety check**, so this agent did NOT:

- download or run its quickstart script,
- install the SDK/packages it names,
- call its faucet, or
- create any market / wallet / transaction.

The design above rests on the **unflagged** sources instead: the official
Solana hackathon page, the pm-AMM homepage (program ID, devnet collateral,
market types, SDK name), and the public repo. Before the 30 Nov smoke test,
the parent agent should independently confirm the builder kit is the official
one (it is linked from the hackathon page's sponsor bounty section) and give
an explicit go to: install the SDK packages, run the zero-to-market smoke
test on devnet, and fund the builder wallet from the devnet faucet. All of it
is devnet-only, $0, and reversible (devnet wallets are disposable).

If that go does not come, the fallback is a client-only build: same UI, same
market list reading, with trades executed through a documented manual path —
but the entry would be much weaker, so the go is strongly recommended.

**Update 29 Nov 12:56 WIB — go given, but smoke test STILL BLOCKED:** Aa gave
explicit go at 12:54 WIB. The agent then fetched the kit doc; that fetch did
not pass a safety check, so per the standing rule the agent did NOT install
any package, download or run any script, call the faucet, create any keypair,
or send any transaction. Nothing on-chain was done; no packages were
installed; the scaffold is untouched. The 30 Nov SDK milestone stays blocked
until the parent weighs the flagged fetch and decides how to proceed (e.g.
explicit confirmation naming the specific install/smoke-test actions, or
verification of the package names through another channel).

**Update 29 Nov 13:02 WIB — SECOND ATTEMPT (package name verified via 2
independent channels, flagged fetch NOT used):**
- Package verified without the flagged fetch: MetaDAO company page for
  Predict (metadao.fi/companies/predict) names "a TypeScript SDK on npm
  (@pm-amm/sdk)", code github.com/sparkfun-labs/pm-amm; `npm view @pm-amm/sdk`
  live: name @pm-amm/sdk, latest 0.2.0 (versions 0.1.0, 0.2.0), MIT,
  "TypeScript SDK for the pm-AMM Solana program — prediction markets,
  commitment vaults, and multi-outcome groups (Paradigm dynamic pm-AMM)".
- **SDK INSTALLED:** `npm install @pm-amm/sdk@0.2.0` in `app/` — 93 packages,
  version confirmed 0.2.0 in package-lock. Usage read from the GitHub repo
  README + DEVNET.md + `scripts/seed-devnet.cjs` (all unflagged) and from the
  installed SDK's own type definitions.
- **Builder wallet (fresh throwaway, devnet-only, gitignored, mode 600):**
  `scripts/devnet-builder-wallet.json` →
  `3BsqqZqbaQ4PnHeDDgZtmte6vvYp6a7hFiGYepT587jB`.
- **mUSDC faucet: OK.** POST https://pm-amm-devnet.vercel.app/api/faucet →
  1,000 mUSDC, sig
  `2xubDYvXaN4Pr56SgzvifHYLqFKqPdAFRSuE4R4K6aGi7NtgatztMeKZWGe7i9BgYtKH1P5a15ahuWzvdLKYWAQS`,
  ATA `gBqDhUAPzXQD76fp5gCQWq52m5r67V3JAttrPVXGnvi`. Verified balance 1,000.
- **BLOCKED — devnet SOL = 0, no programmatic source left.** All tried:
  - `requestAirdrop` on api.devnet.solana.com → **410 Gone: "The RPC faucet
    is closed on this cluster. Request test SOL at https://faucet.solana.com"**.
  - Ankr public devnet RPC → 401 "must authenticate with an API key".
  - pm-AMM faucet SOL drip → `"sol": 0, "solSkipped": "reserve"` (drip
    reserve empty); faucet is also 1 claim/wallet/hour (429 for 59 min).
  - No `~/.config/solana/` and no other devnet-funded Solana keypair on the
    VM (only the fresh builder wallet). No Solana CLI installed.
  - faucet.solana.com is a web UI (GitHub sign-in for higher limits,
    captcha-gated) — needs a live browser, which this agent cannot use.
- **Smoke test script READY:** `scripts/smoke-test.cjs` (create market →
  verify state → swap 5 mUSDC usdcToYes with 1% slippage guard via SDK quote
  → verify YES balance; writes `scripts/smoke-test-result.json`). Ran once:
  fails cleanly at the SOL gate (`Not enough devnet SOL (0)`).
- **UNBLOCK STEP (parent/browser):** fund the builder wallet
  `3BsqqZqbaQ4PnHeDDgZtmte6vvYp6a7hFiGYepT587jB` with 0.5–1 devnet SOL via
  https://faucet.solana.com (browser task or Aa's phone), then run
  `node scripts/smoke-test.cjs` from `~/workspace/hackathons/solana-perps/`.
  No on-chain market/trade has been created yet — zero txs sent.

## 6. Risks

- **Public devnet RPC rate limits (429).** Mitigate: batched reads, ≥15 s
  polling, pause when tab hidden; OrbitFlare free RPC from Dec 1.
- **pm-AMM devnet state:** ~46 expired test markets exist on devnet — filter
  on end time / resolved flag when listing.
- **Resolution centralisation:** disclosed honestly in the submission; the
  product's value is the trading app, not a new resolution mechanism.
- **Schedule overlap:** Reddit build 5–7 Dec + SLAY submit 8 Dec 05:00 WIB.
  This build submits 5 Dec, before the Reddit build starts — no overlap.
