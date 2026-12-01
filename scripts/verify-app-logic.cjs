// Tebak — verification of the app's read + quote code paths against devnet.
//
// Reuses the app's own quote module (app/src/trade/quotes.ts, transpiled to
// app/.verify-tmp by the command below) — not a copy of its logic:
//   cd app && node_modules/.bin/tsc src/trade/quotes.ts --module nodenext \
//     --target es2020 --outDir .verify-tmp --skipLibCheck \
//     --esModuleInterop --moduleResolution nodenext
//   node scripts/verify-app-logic.cjs
// Delete app/.verify-tmp afterwards; it is not part of the app.
//
// Read-only except the faucet probe (fresh throwaway wallet, 1 claim).
// Writes scripts/verify-app-logic-result.json.
const fs = require("node:fs");
const { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey } = require("../app/node_modules/@solana/web3.js");
const { getAssociatedTokenAddress, getAccount } = require("../app/node_modules/@solana/spl-token");
const { PmAmmClient } = require("../app/node_modules/@pm-amm/sdk");

const RPC = "https://api.devnet.solana.com";
const PROGRAM = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const SMOKE_PDA = new PublicKey("C2uFZGc829fgFDEovzosSEBCQEATRGHfeDZr4tijSXk3");
const FAUCET_URL = "https://pm-amm-devnet.vercel.app/api/faucet";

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

(async () => {
  const quotes = await import("../app/.verify-tmp/quotes.js");
  const result = { ok: false, checks: {} };
  const conn = new Connection(RPC, "confirmed");
  const client = PmAmmClient.readOnly(conn, PROGRAM, USDC);
  const nowSec = Math.floor(Date.now() / 1000);

  // 1. Builder wallet balances (read-only).
  const kp = Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(fs.readFileSync("scripts/devnet-builder-wallet.json", "utf8"))),
  );
  const sol = (await conn.getBalance(kp.publicKey)) / LAMPORTS_PER_SOL;
  const usdcAta = await getAssociatedTokenAddress(USDC, kp.publicKey);
  let musdc = 0;
  try { musdc = Number((await getAccount(conn, usdcAta)).amount) / 1e6; } catch { musdc = 0; }
  result.checks.builderBalances = { sol, musdc };
  console.log(`builder: ${sol} SOL, ${musdc} mUSDC`);

  // 2. Live market list (same call the app uses).
  const all = await client.fetchAllMarkets(443);
  const live = [];
  const resolved = [];
  for (const { publicKey, account } of all) {
    const view = quotes.toMarketView(publicKey, account, nowSec);
    (account.resolved || Number(account.endTs.toString()) <= nowSec ? resolved : live).push(view);
  }
  result.checks.marketList = { total: all.length, live: live.length, resolvedOrExpired: resolved.length };
  console.log(`markets: total=${all.length} live=${live.length} resolved/expired=${resolved.length}`);
  for (const v of live.slice(0, 5)) {
    console.log(`  live: "${v.question}" YES=${v.yesPrice === null ? "?" : (v.yesPrice * 100).toFixed(1) + "%"} ${quotes.formatTimeLeft(v.secondsLeft)}`);
  }
  result.checks.liveSample = live.slice(0, 5).map((v) => ({ pda: v.pda, question: v.question, yesPrice: v.yesPrice, secondsLeft: v.secondsLeft }));

  // 3. Smoke-test market read + quotes via the app's own code path.
  // The market expired (1h duration on 29 Nov), so price it at a synthetic
  // time inside its window to exercise the quote math on real reserves.
  const smoke = await client.fetchMarket(SMOKE_PDA);
  if (!smoke) throw new Error("smoke-test market not found on-chain");
  const midTs = Number(smoke.startTs.toString()) + 1800;
  const view = quotes.toMarketView(SMOKE_PDA, smoke, midTs);
  const buyQ = quotes.quoteBuy(view, "yes", 2);
  const sellQ = quotes.quoteSell(view, "yes", 2);
  result.checks.smokeMarket = {
    question: view.question,
    yesPriceAtMidWindow: view.yesPrice,
    lEff: view.lEff,
    buy2Usdc: buyQ,
    sell2Yes: sellQ,
  };
  console.log(`smoke market: "${view.question}" price=${view.yesPrice === null ? "?" : (view.yesPrice * 100).toFixed(2) + "%"} lEff=${view.lEff.toFixed(0)}`);
  console.log(`  quoteBuy 2 mUSDC YES: expectedOut=${buyQ?.expectedOut.toFixed(4)} minOutMicro=${buyQ?.minOutMicro}`);
  console.log(`  quoteSell 2 YES: expectedOutUsdc=${sellQ?.expectedOutUsdc.toFixed(4)} minOutMicro=${sellQ?.minOutMicro}`);
  if (!buyQ || !(buyQ.expectedOut > 0 && buyQ.expectedOut < 5)) throw new Error("buy quote out of sane range");
  if (!sellQ || !(sellQ.expectedOutUsdc > 0 && sellQ.expectedOutUsdc < 3)) throw new Error("sell quote out of sane range");

  // 4. Faucet probe with a fresh throwaway wallet (burner funding path).
  const fresh = Keypair.generate();
  const fres = await fetch(FAUCET_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ wallet: fresh.publicKey.toBase58() }),
  });
  const fdata = await fres.json().catch(() => ({}));
  result.checks.faucet = { httpStatus: fres.status, body: fdata, wallet: fresh.publicKey.toBase58() };
  console.log(`faucet: HTTP ${fres.status} ->`, JSON.stringify(fdata));
  if (fres.ok && fdata.ok) {
    await sleep(3000);
    const bal = await conn.getBalance(fresh.publicKey);
    let fmusdc = 0;
    try {
      const ata = await getAssociatedTokenAddress(USDC, fresh.publicKey);
      fmusdc = Number((await getAccount(conn, ata)).amount) / 1e6;
    } catch { fmusdc = 0; }
    result.checks.faucet.verifiedBalances = { sol: bal / LAMPORTS_PER_SOL, musdc: fmusdc };
    console.log(`  faucet wallet verified: ${bal / LAMPORTS_PER_SOL} SOL, ${fmusdc} mUSDC`);
  }

  result.ok = true;
  fs.writeFileSync("scripts/verify-app-logic-result.json", JSON.stringify(result, null, 2));
  console.log("\nVERIFY APP LOGIC OK");
})().catch((e) => {
  console.error("\nVERIFY FAILED:", e.message);
  process.exit(1);
});
