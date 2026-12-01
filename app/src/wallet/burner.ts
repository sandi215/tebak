// Tebak — burner wallet (own implementation).
//
// Pattern: each visitor gets a throwaway devnet Keypair created in the
// browser, persisted in localStorage, and funded automatically from the
// pm-AMM devnet faucet (1,000 mUSDC + a small SOL drip). No wallet install,
// no popups, one-tap trading. Devnet only — the key never leaves the
// browser and the UI says so. This follows the same pattern as the pm-AMM
// burner-wallet kit, implemented here from the SDK docs rather than copied.
import bs58 from "bs58";
import { Keypair, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddress, getAccount } from "@solana/spl-token";
import type { Connection } from "@solana/web3.js";
import { FAUCET_URL, MUSDC_MINT } from "../config";

const STORAGE_KEY = "tebak-burner-v1";

export interface BurnerBalances {
  sol: number;
  musdc: number;
}

export interface FaucetResult {
  ok: boolean;
  signature?: string;
  amount?: number;
  sol?: number;
  /** Human-readable message (including the 1 claim/hour wait notice). */
  message: string;
}

export function loadBurnerKeypair(): Keypair {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const kp = Keypair.fromSecretKey(bs58.decode(raw));
      if (kp.publicKey) return kp;
    }
  } catch {
    // Corrupt entry — fall through and create a fresh wallet.
  }
  const kp = Keypair.generate();
  try {
    localStorage.setItem(STORAGE_KEY, bs58.encode(kp.secretKey));
  } catch {
    // Storage unavailable (private mode) — wallet lives for this session only.
  }
  return kp;
}

/** Replace the burner with a fresh wallet (old key is discarded). */
export function resetBurnerKeypair(): Keypair {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
  return loadBurnerKeypair();
}

export async function requestFaucet(
  pubkey: PublicKey,
): Promise<FaucetResult> {
  try {
    const res = await fetch(FAUCET_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet: pubkey.toBase58() }),
    });
    const data = (await res.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    if (!res.ok || data.ok !== true) {
      const detail =
        typeof data === "object" && data !== null
          ? String(
              (data as { error?: unknown; message?: unknown }).error ??
                (data as { message?: unknown }).message ??
                `faucet HTTP ${res.status}`,
            )
          : `faucet HTTP ${res.status}`;
      const retry =
        res.status === 429
          ? " The faucet allows 1 claim per wallet per hour — try again later."
          : "";
      return { ok: false, message: `Faucet: ${detail}.${retry}` };
    }
    return {
      ok: true,
      signature:
        typeof data.signature === "string" ? data.signature : undefined,
      amount: typeof data.amount === "number" ? data.amount : undefined,
      sol: typeof data.sol === "number" ? data.sol : undefined,
      message: `Funded: ${String(data.amount ?? 1000)} mUSDC${
        typeof data.sol === "number" && data.sol > 0
          ? ` + ${data.sol} SOL`
          : ""
      }.`,
    };
  } catch (e) {
    return {
      ok: false,
      message: `Faucet request failed: ${e instanceof Error ? e.message : String(e)}`,
    };
  }
}

export async function getBurnerBalances(
  connection: Connection,
  pubkey: PublicKey,
): Promise<BurnerBalances> {
  const [lamports, musdc] = await Promise.all([
    connection.getBalance(pubkey).catch(() => 0),
    (async () => {
      try {
        const ata = await getAssociatedTokenAddress(MUSDC_MINT, pubkey);
        const acc = await getAccount(connection, ata);
        return Number(acc.amount) / 1e6;
      } catch {
        return 0;
      }
    })(),
  ]);
  return { sol: lamports / LAMPORTS_PER_SOL, musdc };
}
