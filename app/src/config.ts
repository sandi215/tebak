// Tebak — devnet-only constants + guards.
//
// Sources: Solana Perps & Prediction Markets Hackathon (program ID, mUSDC
// mint, RPC and faucet are the pm-AMM devnet deployment). The same program
// ID also runs on mainnet with REAL USDC — so every constant below is
// checked at runtime and the app refuses to run against mainnet.
import { PublicKey } from "@solana/web3.js";

export const PROGRAM_ID = new PublicKey(
  "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y",
);
export const MUSDC_MINT = new PublicKey(
  "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ",
);
// Mainnet USDC (Circle) — listed ONLY so we can refuse it, never to use it.
export const MAINNET_USDC_MINT = new PublicKey(
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
);

export const RPC_URL = "https://api.devnet.solana.com";
export const FAUCET_URL = "https://pm-amm-devnet.vercel.app/api/faucet";
export const EXPLORER_TX = (sig: string) =>
  `https://solscan.io/tx/${sig}?cluster=devnet`;
export const EXPLORER_ACCOUNT = (addr: string) =>
  `https://solscan.io/account/${addr}?cluster=devnet`;

/** Current binary-market account size — filters out old-layout accounts. */
export const MARKET_DATA_SIZE = 443;

/** Poll interval for the market list (public devnet RPC rate-limits). */
export const POLL_MS = 20_000;

/** Rough rent + fees for creating one market (~0.05 SOL per the kit doc). */
export const CREATE_MARKET_MIN_SOL = 0.05;

/** Devnet guard: refuse anything that is not the devnet RPC / mUSDC mint. */
export function assertDevnet(rpcUrl: string, mint: PublicKey): void {
  if (!rpcUrl.includes("devnet")) {
    throw new Error(`Refusing non-devnet RPC: ${rpcUrl}`);
  }
  if (mint.equals(MAINNET_USDC_MINT)) {
    throw new Error("Refusing mainnet USDC mint — devnet mUSDC only.");
  }
  if (!mint.equals(MUSDC_MINT)) {
    throw new Error(`Unexpected collateral mint: ${mint.toBase58()}`);
  }
}
