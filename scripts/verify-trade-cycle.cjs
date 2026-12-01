// Tebak — full trade-cycle verification on devnet (builder wallet).
//
// Creates a 5-minute market, buys 2 mUSDC of YES (the app's quote path),
// sells half back, waits for expiry, resolves YES as creator, and claims
// the remaining YES tokens. Tiny amounts, devnet only.
// Writes scripts/verify-trade-cycle-result.json. Takes ~6 minutes.
const fs = require("node:fs");
const { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey } = require("../app/node_modules/@solana/web3.js");
const { getAssociatedTokenAddress, getAccount } = require("../app/node_modules/@solana/spl-token");
const anchor = require("../app/node_modules/@anchor-lang/core");
const { PmAmmClient } = require("../app/node_modules/@pm-amm/sdk");

const RPC = "https://api.devnet.solana.com";
const PROGRAM = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
Connection.prototype.confirmTransaction = async function (strategy) {
  const signature = typeof strategy === "string" ? strategy : strategy.signature;
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    const { value } = await this.getSignatureStatuses([signature], { searchTransactionHistory: true });
    const st = value && value[0];
    if (st) {
      if (st.err) return { context: { slot: st.slot }, value: { err: st.err } };
      if (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")
        return { context: { slot: st.slot }, value: { err: null } };
    }
    await sleep(1000);
  }
  throw new Error(`Transaction ${signature} was not confirmed in 90 seconds (HTTP poll)`);
};

class NodeWallet {
  constructor(payer) { this.payer = payer; }
  get publicKey() { return this.payer.publicKey; }
  async signTransaction(tx) { tx.partialSign(this.payer); return tx; }
  async signAllTransactions(txs) { txs.forEach((t) => t.partialSign(this.payer)); return txs; }
}

async function tokenBal(conn, mint, owner) {
  try {
    const ata = await getAssociatedTokenAddress(mint, owner);
    return Number((await getAccount(conn, ata)).amount) / 1e6;
  } catch { return 0; }
}

(async () => {
  const quotes = await import("../app/.verify-tmp/quotes.js");
  const result = { ok: false, steps: {} };
  const kp = Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(fs.readFileSync("scripts/devnet-builder-wallet.json", "utf8"))),
  );
  const conn = new Connection(RPC, "confirmed");
  const provider = new anchor.AnchorProvider(conn, new NodeWallet(kp), { commitment: "confirmed" });
  const client = PmAmmClient.fromProvider(provider, PROGRAM, USDC);
  const nowSec = () => Math.floor(Date.now() / 1000);

  // 1. Create a 300s market.
  const created = await client.send.createMarket({
    name: "Tebak verify: will this 5-min market resolve YES?",
    durationSecs: 360, // 6 min, not 300: the chain takes endTs from the
    // client's clock, and on-chain clock skew rejects exactly-300s markets
    // with InvalidDuration (6012) — verified 1 Dec 2026.
    initialPriceBps: 5000,
    depositUsdc: 10,
  });
  console.log("1. market:", created.marketPda, "sig:", created.signature);
  result.steps.createMarket = created;
  await sleep(3000);

  // 2. Buy 2 mUSDC of YES via the app's quote path (50% guard, 1 retry at 30%).
  const pda = new PublicKey(created.marketPda);
  let market = await client.fetchMarket(pda);
  let view = quotes.toMarketView(pda, market, nowSec());
  console.log(`   price: ${(view.yesPrice * 100).toFixed(2)}% YES`);
  const buyQ = quotes.quoteBuy(view, "yes", 2);
  console.log(`   buy quote: ~${buyQ.expectedOut.toFixed(4)} YES, minOut=${buyQ.minOutMicro}`);
  let buySig;
  try {
    buySig = await client.send.swap(pda, "usdcToYes", 2_000_000, buyQ.minOutMicro);
  } catch (e) {
    if (!quotes.isSlippageError(e)) throw e;
    console.log("   SlippageExceeded on first attempt — retrying once with looser guard");
    result.steps.buyRetry = true;
    const retryQ = quotes.quoteBuy(view, "yes", 2, 0.3);
    buySig = await client.send.swap(pda, "usdcToYes", 2_000_000, retryQ.minOutMicro);
  }
  console.log("2. buy sig:", buySig);
  result.steps.buy = { signature: buySig, quotedOut: buyQ.expectedOut };
  await sleep(3000);
  const yesBal = await tokenBal(conn, market.yesMint, kp.publicKey);
  console.log(`   YES balance after buy: ${yesBal} (quoted ~${buyQ.expectedOut.toFixed(4)})`);
  result.steps.yesAfterBuy = yesBal;
  if (yesBal <= 0) throw new Error("YES balance 0 after buy");

  // 3. Sell half the YES back.
  const sellAmt = yesBal / 2;
  market = await client.fetchMarket(pda);
  view = quotes.toMarketView(pda, market, nowSec());
  const sellQ = quotes.quoteSell(view, "yes", sellAmt);
  console.log(`   sell quote: ${sellAmt.toFixed(4)} YES -> ~${sellQ.expectedOutUsdc.toFixed(4)} mUSDC`);
  const sellSig = await client.send.swap(pda, "yesToUsdc", Math.floor(sellAmt * 1e6), sellQ.minOutMicro);
  console.log("3. sell sig:", sellSig);
  result.steps.sell = { signature: sellSig, amountYes: sellAmt, quotedUsdc: sellQ.expectedOutUsdc };
  await sleep(3000);
  const yesAfterSell = await tokenBal(conn, market.yesMint, kp.publicKey);
  const usdcAfterSell = await tokenBal(conn, USDC, kp.publicKey);
  console.log(`   after sell: YES=${yesAfterSell} mUSDC=${usdcAfterSell}`);
  result.steps.afterSell = { yes: yesAfterSell, musdc: usdcAfterSell };

  // 4. Wait for expiry, then resolve YES (builder is the creator).
  const endTs = Number(market.endTs.toString());
  const waitMs = Math.max(0, (endTs - nowSec() + 5) * 1000);
  console.log(`4. waiting ${Math.ceil(waitMs / 1000)}s for expiry…`);
  await sleep(waitMs);
  const resolveSig = await client.send.resolveMarket(pda, "yes");
  console.log("   resolve sig:", resolveSig);
  result.steps.resolve = { signature: resolveSig, side: "yes" };
  await sleep(3000);
  market = await client.fetchMarket(pda);
  console.log(`   resolved=${market.resolved} winningSide=${market.winningSide}`);
  result.steps.resolvedState = { resolved: market.resolved, winningSide: market.winningSide };
  if (!market.resolved || market.winningSide !== 1) throw new Error("market did not resolve YES");

  // 5. Claim winnings (1 mUSDC per remaining YES token).
  const usdcBeforeClaim = await tokenBal(conn, USDC, kp.publicKey);
  const claimSig = await client.send.claimWinnings(pda);
  console.log("5. claim sig:", claimSig);
  result.steps.claim = { signature: claimSig };
  await sleep(3000);
  const usdcAfterClaim = await tokenBal(conn, USDC, kp.publicKey);
  const yesAfterClaim = await tokenBal(conn, market.yesMint, kp.publicKey);
  console.log(`   mUSDC ${usdcBeforeClaim} -> ${usdcAfterClaim} (claimed ~${(usdcAfterClaim - usdcBeforeClaim).toFixed(4)}, held ${yesAfterSell.toFixed(4)} YES)`);
  console.log(`   YES after claim: ${yesAfterClaim}`);
  result.steps.claimResult = { musdcBefore: usdcBeforeClaim, musdcAfter: usdcAfterClaim, yesAfter: yesAfterClaim };

  result.ok = true;
  result.marketPda = created.marketPda;
  fs.writeFileSync("scripts/verify-trade-cycle-result.json", JSON.stringify(result, null, 2));
  console.log("\nVERIFY TRADE CYCLE OK — market:", created.marketPda);
})().catch((e) => {
  console.error("\nVERIFY TRADE CYCLE FAILED:", e.message);
  process.exit(1);
});
