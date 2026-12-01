/**
 * Tebak — pm-AMM devnet smoke test (zero-to-market).
 *
 * Flow: create a binary market -> verify on-chain state -> buy YES with
 * mUSDC -> verify the YES token balance.
 *
 * Devnet only. Needs the builder wallet funded first:
 *   node scripts/fund-devnet-wallet.cjs   (mUSDC faucet; SOL via faucet.solana.com)
 * Then:
 *   node scripts/smoke-test.cjs
 *
 * Writes a machine-readable result to scripts/smoke-test-result.json.
 */
const fs = require("node:fs");
const { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey } = require("../app/node_modules/@solana/web3.js");
const { getAssociatedTokenAddress, getAccount } = require("../app/node_modules/@solana/spl-token");
const anchor = require("../app/node_modules/@anchor-lang/core");
const { PmAmmClient, decodeName, estimateSwapOutput, i80f48ToNumber } = require("../app/node_modules/@pm-amm/sdk");

const RPC = process.env.NEXT_PUBLIC_RPC_URL || "https://api.devnet.solana.com";
const PROGRAM = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");

const MARKET_NAME = "Tebak smoke test: SOL di atas $200 akhir Des 2026?";
const DURATION_SECS = 3600; // 1h (>= 300s on-chain minimum)
const INITIAL_PRICE_BPS = 5000; // 50/50
const DEPOSIT_USDC = 10; // initial LP deposit, mUSDC
const SWAP_USDC = 5; // buy YES with 5 mUSDC

class NodeWallet {
  constructor(payer) {
    this.payer = payer;
  }
  get publicKey() {
    return this.payer.publicKey;
  }
  async signTransaction(tx) {
    tx.partialSign(this.payer);
    return tx;
  }
  async signAllTransactions(txs) {
    txs.forEach((t) => t.partialSign(this.payer));
    return txs;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// NOTE (VM 2026-11-29): the `ws` lib used by @solana/web3.js ignores the
// egress proxy, so wss://api.devnet.solana.com never connects here and the
// SDK's websocket-based confirmation always times out at 30s even though
// the tx lands fine (verified: first createMarket tx finalized on-chain).
// Poll getSignatureStatuses over HTTPS instead.
Connection.prototype.confirmTransaction = async function (strategy, commitment) {
  const signature = typeof strategy === "string" ? strategy : strategy.signature;
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    const { value } = await this.getSignatureStatuses([signature], { searchTransactionHistory: true });
    const st = value && value[0];
    if (st) {
      if (st.err) return { context: { slot: st.slot }, value: { err: st.err } };
      if (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized") {
        return { context: { slot: st.slot }, value: { err: null } };
      }
    }
    await sleep(1000);
  }
  throw new Error(`Transaction ${signature} was not confirmed in 90 seconds (HTTP poll)`);
};

(async () => {
  const result = { ok: false, steps: {} };
  const kp = Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(fs.readFileSync("scripts/devnet-builder-wallet.json", "utf8"))),
  );
  const conn = new Connection(RPC, "confirmed");
  console.log("wallet:", kp.publicKey.toBase58());

  const sol = (await conn.getBalance(kp.publicKey)) / LAMPORTS_PER_SOL;
  console.log("SOL balance:", sol);
  result.steps.solBalance = sol;
  if (sol < 0.05) {
    throw new Error(
      `Not enough devnet SOL (${sol}). Fund ${kp.publicKey.toBase58()} at https://faucet.solana.com (0.5-1 SOL), then re-run.`,
    );
  }

  const usdcAta = await getAssociatedTokenAddress(USDC, kp.publicKey);
  const usdcBefore = Number((await getAccount(conn, usdcAta)).amount) / 1e6;
  console.log("mUSDC balance:", usdcBefore);
  result.steps.musdcBefore = usdcBefore;
  if (usdcBefore < DEPOSIT_USDC + SWAP_USDC) {
    throw new Error(`Not enough mUSDC (${usdcBefore}). Re-run scripts/fund-devnet-wallet.cjs (1 claim/hour).`);
  }

  const provider = new anchor.AnchorProvider(conn, new NodeWallet(kp), { commitment: "confirmed" });
  const client = PmAmmClient.fromProvider(provider, PROGRAM, USDC);

  // 1. Create market.
  console.log(`\n1. createMarket "${MARKET_NAME}" ...`);
  const created = await client.send.createMarket({
    name: MARKET_NAME,
    durationSecs: DURATION_SECS,
    initialPriceBps: INITIAL_PRICE_BPS,
    depositUsdc: DEPOSIT_USDC,
  });
  console.log("   marketId:", created.marketId, "market:", created.marketPda, "sig:", created.signature);
  result.steps.createMarket = created;

  // 2. Read back on-chain state.
  await sleep(2000);
  const marketPda = new PublicKey(created.marketPda);
  const market = await client.fetchMarket(marketPda);
  if (!market) throw new Error("fetchMarket returned null after create");
  console.log(
    "   state: name=%s resolved=%s endTs=%s reserveYes=%s reserveNo=%s lZero=%s",
    decodeName(market.name),
    market.resolved,
    market.endTs.toString(),
    market.reserveYes.toString(),
    market.reserveNo.toString(),
    market.lZero.toString(),
  );
  result.steps.marketState = {
    name: decodeName(market.name),
    resolved: market.resolved,
    endTs: market.endTs.toString(),
    reserveYes: market.reserveYes.toString(),
    reserveNo: market.reserveNo.toString(),
    lZero: market.lZero.toString(),
    yesMint: market.yesMint.toBase58(),
    noMint: market.noMint.toBase58(),
    vault: market.vault.toBase58(),
  };

  // 3. Swap: buy YES with SWAP_USDC mUSDC (1% slippage guard via SDK quote).
  // NOTE (2026-11-29): reserves/lZero are I80F48 fixed-point on-chain — the
  // raw u128 ints must go through i80f48ToNumber first. Passing the raw ints
  // inflates the quote to ~2.8e21, which BN rejects ("Invalid character")
  // and would overflow the u64 min_output anyway.
  const quote = estimateSwapOutput(
    i80f48ToNumber(market.reserveYes.toString()),
    i80f48ToNumber(market.reserveNo.toString()),
    i80f48ToNumber(market.lZero.toString()),
    SWAP_USDC * 1e6,
    "yes",
  );
  // NOTE (2026-11-29): the SDK quote OVERSTATES the on-chain output — a 1%
  // guard trips SlippageExceeded (6007) on-chain. Measured: 5 mUSDC bought
  // 8.626529 YES vs a 15.0M-micro quote (~57% of quote). Use a loose 50%
  // guard for the smoke test; the real app must calibrate the guard from
  // live swaps.
  const minOut = Math.floor(quote.output * 0.5);
  console.log(`\n3. swap usdcToYes ${SWAP_USDC} mUSDC (quote out=${quote.output} micro, minOut=${minOut}) ...`);
  const swapSig = await client.send.swap(marketPda, "usdcToYes", SWAP_USDC * 1e6, minOut);
  console.log("   swap sig:", swapSig);
  result.steps.swap = { signature: swapSig, amountUsdc: SWAP_USDC, quotedOutMicro: quote.output, minOutMicro: minOut };

  // 4. Verify YES token balance.
  await sleep(2000);
  const yesAta = await getAssociatedTokenAddress(market.yesMint, kp.publicKey);
  const yesBal = Number((await getAccount(conn, yesAta)).amount) / 1e6;
  const usdcAfter = Number((await getAccount(conn, usdcAta)).amount) / 1e6;
  console.log(`\n4. verify: YES balance=${yesBal} mUSDC balance=${usdcAfter} (was ${usdcBefore})`);
  result.steps.balancesAfter = { yes: yesBal, musdc: usdcAfter };
  if (yesBal <= 0) throw new Error("YES balance is 0 after swap — trade did not land");

  result.ok = true;
  result.marketPda = created.marketPda;
  result.marketId = created.marketId;
  fs.writeFileSync("scripts/smoke-test-result.json", JSON.stringify(result, null, 2));
  console.log("\nSMOKE TEST OK — market:", created.marketPda, "| YES held:", yesBal);
})().catch((e) => {
  console.error("\nSMOKE TEST FAILED:", e.message);
  process.exit(1);
});
