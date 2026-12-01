// Tebak — seed live markets for launch (run once on 1 Dec).
//
// Creates 4 markets ending 5 Dec (before the submission deadline) so the
// app is not empty at launch. Builder wallet only, devnet only.
//   node scripts/seed-markets.cjs
// Writes scripts/seed-markets-result.json.
const fs = require("node:fs");
const { Connection, Keypair, PublicKey } = require("../app/node_modules/@solana/web3.js");
const anchor = require("../app/node_modules/@anchor-lang/core");
const { PmAmmClient } = require("../app/node_modules/@pm-amm/sdk");

const RPC = "https://api.devnet.solana.com";
const PROGRAM = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");

// End: 5 Dec 2026, 12:00 UTC (well before submissions close 21:00 UTC).
const END_TS = Math.floor(Date.parse("2026-12-05T12:00:00Z") / 1000);

const MARKETS = [
  { name: "Will SOL close above $200 on 5 Dec 2026?", initialPriceBps: 5000, depositUsdc: 20 },
  { name: "Will BTC close above $90,000 on 5 Dec 2026?", initialPriceBps: 5000, depositUsdc: 20 },
  { name: "Will the Solana hackathon get 1,000+ builders?", initialPriceBps: 6000, depositUsdc: 10 },
  { name: "Will ETH close above $3,000 on 5 Dec 2026?", initialPriceBps: 5000, depositUsdc: 10 },
];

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

(async () => {
  const kp = Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(fs.readFileSync("scripts/devnet-builder-wallet.json", "utf8"))),
  );
  const conn = new Connection(RPC, "confirmed");
  const provider = new anchor.AnchorProvider(conn, new NodeWallet(kp), { commitment: "confirmed" });
  const client = PmAmmClient.fromProvider(provider, PROGRAM, USDC);
  const durationSecs = END_TS - Math.floor(Date.now() / 1000);
  if (durationSecs < 360) throw new Error("Seed end time is too soon — update END_TS.");
  const out = [];
  for (const m of MARKETS) {
    const created = await client.send.createMarket({ ...m, durationSecs });
    console.log(`created "${m.name}" -> ${created.marketPda} (${created.signature})`);
    out.push({ ...m, ...created });
    await sleep(2000);
  }
  fs.writeFileSync("scripts/seed-markets-result.json", JSON.stringify(out, null, 2));
  console.log("\nSEED MARKETS OK:", out.length);
})().catch((e) => {
  console.error("\nSEED FAILED:", e.message);
  process.exit(1);
});
