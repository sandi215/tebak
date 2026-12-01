// Fund the throwaway devnet builder wallet: SOL airdrop + pm-AMM mUSDC faucet.
// Devnet only. No mainnet, no real funds.
const fs = require("node:fs");
const { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey } = require("../app/node_modules/@solana/web3.js");

const RPC = "https://api.devnet.solana.com";
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
const FAUCET_URL = "https://pm-amm-devnet.vercel.app/api/faucet";

(async () => {
  const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync("scripts/devnet-builder-wallet.json", "utf8"))));
  const conn = new Connection(RPC, "confirmed");
  console.log("wallet:", kp.publicKey.toBase58());

  // 1. Devnet SOL airdrop (public faucet via RPC).
  try {
    const sig = await conn.requestAirdrop(kp.publicKey, 1 * LAMPORTS_PER_SOL);
    await conn.confirmTransaction(sig, "confirmed");
    console.log("SOL airdrop sig:", sig);
  } catch (e) {
    console.log("SOL airdrop FAILED:", e.message);
  }
  console.log("SOL balance:", (await conn.getBalance(kp.publicKey)) / LAMPORTS_PER_SOL);

  // 2. pm-AMM mUSDC faucet (also may drip SOL — see DEVNET.md).
  try {
    const res = await fetch(FAUCET_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet: kp.publicKey.toBase58() }),
    });
    const body = await res.json().catch(() => ({}));
    console.log("mUSDC faucet HTTP", res.status, JSON.stringify(body));
  } catch (e) {
    console.log("mUSDC faucet FAILED:", e.message);
  }

  // 3. Balances after funding.
  console.log("SOL balance:", (await conn.getBalance(kp.publicKey)) / LAMPORTS_PER_SOL);
  try {
    const { getAssociatedTokenAddress, getAccount } = require("../app/node_modules/@solana/spl-token");
    const ata = await getAssociatedTokenAddress(USDC_MINT, kp.publicKey);
    const acc = await getAccount(conn, ata);
    console.log("mUSDC balance:", Number(acc.amount) / 1e6, "ATA:", ata.toBase58());
  } catch (e) {
    console.log("mUSDC balance check FAILED:", e.message);
  }
})().catch((e) => { console.error(e); process.exit(1); });
