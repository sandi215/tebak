// Tebak — market view + quote helpers (own implementation, built on the
// public `@pm-amm/sdk/math` exports).
//
// Why the guards are loose: stored reserves date from `lastAccrualTs` and
// every swap accrues first, so a quote from raw stored reserves overstates
// the on-chain output. The 29 Nov smoke test measured it: 5 mUSDC quoted
// ~15.0 YES but landed 8.63 YES (~57% of quote), and a 1% guard tripped
// SlippageExceeded (6007) on-chain. So:
//   - quotes use time-decayed effective liquidity
//     L_eff = L0 * sqrt(remaining seconds) (pm-AMM paper),
//   - the 2% swap fee is applied by hand (estimateSwapOutput is fee-unaware),
//   - minOutput defaults to 50% of the quoted output, with one retry at 30%
//     if the chain still reports SlippageExceeded.
// The decayed quote is now near-exact (8.6250 quoted vs 8.626529 landed on
// the 29 Nov smoke-test trade), so the 50% guard is pure protection, not a
// correction. A low minOutput only weakens slippage protection on devnet
// play money; the UI always shows the quote as an estimate ("~") and the
// actual amount received after the transaction lands.
import { mapAnchorError, type MarketAccount } from "@pm-amm/sdk";
import {
  capitalPhi,
  estimateSwapOutput,
  i80f48ToNumber,
  phi,
} from "@pm-amm/sdk/math";
import type { PublicKey } from "@solana/web3.js";

export const SWAP_FEE = 0.02;
export const DEFAULT_GUARD = 0.5; // minOutput = 50% of quoted output
export const RETRY_GUARD = 0.3; // one retry at 30% after SlippageExceeded
export const USDC_DP = 6;

export interface MarketView {
  pda: string;
  question: string;
  authority: string;
  marketId: string;
  startTs: number;
  endTs: number;
  lastAccrualTs: number;
  resolved: boolean;
  /** 0 = unresolved, 1 = YES won, 2 = NO won. */
  winningSide: number;
  yesMint: string;
  noMint: string;
  /** Current YES price, 0..1 (null when it cannot be computed). */
  yesPrice: number | null;
  /** Effective liquidity (micro units, float) used for the quote. */
  lEff: number;
  /** Accrued reserves (micro units) — see accrueReserves. */
  reserveYes: number;
  reserveNo: number;
  /** Seconds until endTs (negative when ended). */
  secondsLeft: number;
  /** Pool value in mUSDC at the current price (rough, for display). */
  poolValueUsdc: number | null;
}

/**
 * Accrue stored reserves to "now" before pricing or quoting.
 *
 * Stored reserves date from `lastAccrualTs`; every swap accrues first, so
 * quoting stale reserves against today's L_eff over-promises (+15–80%) and
 * can even price a market at 100%. Accrual preserves the price: with
 * u = (y - x) / L_old and p = Phi(u), the curve state at any L is
 * x = L*(u*p + phi(u) - u), y = L*(u*p + phi(u)). So the accrued reserves
 * are the same formulas evaluated at L_new = L0*sqrt(endTs - now).
 *
 * Verified 1 Dec 2026 on the smoke-test market: stored reserves give
 * u = 0.344, p = 63.5% at any time (the raw stale-reserve quote said 68.7%
 * an hour later), and a buy quote against accrued reserves is consistent
 * (average execution price sits between the pre- and post-trade price).
 */
export function accrueReserves(
  m: MarketAccount,
  nowSec: number,
): { reserveYes: number; reserveNo: number; lEff: number; price: number | null } {
  const startTs = Number(m.startTs.toString());
  const endTs = Number(m.endTs.toString());
  const lastAccrualTs = Number(m.lastAccrualTs.toString());
  const lZero = i80f48ToNumber(m.lZero.toString());
  const x = i80f48ToNumber(m.reserveYes.toString());
  const y = i80f48ToNumber(m.reserveNo.toString());
  const remOld = Math.max(0, endTs - lastAccrualTs);
  const remNew = Math.max(0, endTs - nowSec);
  const lOld = lZero * Math.sqrt(remOld);
  const lNew = lZero * Math.sqrt(remNew);
  if (lOld <= 0 || lNew <= 0 || !Number.isFinite(x) || !Number.isFinite(y)) {
    return { reserveYes: x, reserveNo: y, lEff: lNew, price: null };
  }
  const u = (y - x) / lOld;
  const p = capitalPhi(u);
  if (!Number.isFinite(p) || p <= 0 || p >= 1) {
    return { reserveYes: x, reserveNo: y, lEff: lNew, price: null };
  }
  const pu = phi(u);
  return {
    reserveYes: lNew * (u * p + pu - u),
    reserveNo: lNew * (u * p + pu),
    lEff: lNew,
    price: p,
  };
}

export function toMarketView(
  pda: PublicKey,
  m: MarketAccount,
  nowSec: number = Math.floor(Date.now() / 1000),
): MarketView {
  const startTs = Number(m.startTs.toString());
  const endTs = Number(m.endTs.toString());
  const lastAccrualTs = Number(m.lastAccrualTs.toString());
  const remaining = Math.max(0, endTs - nowSec);
  // pm-AMM time decay: L_eff = L0 * sqrt(T - t), with (T - t) in SECONDS.
  // (NOT sqrt of the remaining fraction — that understates L_eff ~60x and
  // saturates the price at 0/1. Verified numerically 1 Dec 2026 against the
  // 29 Nov smoke-test trade: with L_eff = L0*sqrt(3600s) the quote for
  // 5 mUSDC -> YES is 8.6250 tokens vs 8.626529 actually landed on-chain;
  // the old raw-L0 quote said 15.0. Pool value L_eff*phi(0) = 10.00 mUSDC
  // also matches the 10 mUSDC seed deposit exactly.)
  // Reserves are accrued to `nowSec` first (see accrueReserves) so the
  // price and quotes use the curve state the next on-chain swap will see.
  const { reserveYes, reserveNo, lEff, price: yesPrice } = accrueReserves(m, nowSec);
  let poolValueUsdc: number | null = null;
  if (yesPrice !== null && lEff > 0) {
    // V(P) = L_eff * phi(Phi^-1(P)); phi(0)=0.399 at p=0.5, order ~L_eff*0.4.
    // Displayed only as a rough pool size; keep it simple and honest.
    poolValueUsdc = (lEff * 0.4) / 1e6;
  }
  return {
    pda: pda.toBase58(),
    question: decodeMarketName(m),
    authority: m.authority.toBase58(),
    marketId: m.marketId.toString(),
    startTs,
    endTs,
    lastAccrualTs,
    resolved: m.resolved,
    winningSide: m.winningSide,
    yesMint: m.yesMint.toBase58(),
    noMint: m.noMint.toBase58(),
    yesPrice,
    lEff,
    reserveYes,
    reserveNo,
    secondsLeft: endTs - nowSec,
    poolValueUsdc,
  };
}

export function decodeMarketName(m: MarketAccount): string {
  try {
    const bytes = new Uint8Array(m.name);
    let end = bytes.length;
    while (end > 0 && bytes[end - 1] === 0) end--;
    return new TextDecoder().decode(bytes.slice(0, end)) || "(unnamed market)";
  } catch {
    return "(unnamed market)";
  }
}

export interface BuyQuote {
  /** Expected outcome tokens (human units), fee-adjusted estimate. */
  expectedOut: number;
  /** minOutput in raw micro units, at the given guard. */
  minOutMicro: number;
  priceAfter: number;
  priceImpactPct: number;
}

/** Buy YES/NO with `amountUsdc` mUSDC. amountIn is gross; the curve sees 98%. */
export function quoteBuy(
  view: MarketView,
  side: "yes" | "no",
  amountUsdc: number,
  guard: number = DEFAULT_GUARD,
): BuyQuote | null {
  if (!view.yesPrice || view.lEff <= 0) return null;
  const amountInMicro = Math.floor(amountUsdc * 1e6);
  if (amountInMicro <= 0) return null;
  const curveIn = Math.floor(amountInMicro * (1 - SWAP_FEE));
  const est = estimateSwapOutput(
    view.reserveYes,
    view.reserveNo,
    view.lEff,
    curveIn,
    side,
  );
  if (!Number.isFinite(est.output) || est.output <= 0) return null;
  return {
    expectedOut: est.output / 1e6,
    minOutMicro: Math.max(1, Math.floor(est.output * guard)),
    priceAfter: est.priceAfter,
    priceImpactPct: est.priceImpact * 100,
  };
}

export interface SellQuote {
  /** Expected mUSDC out (human units), fee-adjusted estimate. */
  expectedOutUsdc: number;
  /** minOutput in raw micro units, at the given guard. */
  minOutMicro: number;
}

/**
 * Sell `amountTokens` of YES/NO back for mUSDC. estimateSwapOutput only
 * covers buys, so invert the buy curve by bisection: find the USDC input U
 * whose buy output equals the tokens being sold, then the sell pays ~0.98*U
 * (2% fee comes off the USDC leg on a sell). Falls back to a price-based
 * estimate when the curve inversion fails.
 */
export function quoteSell(
  view: MarketView,
  side: "yes" | "no",
  amountTokens: number,
  guard: number = DEFAULT_GUARD,
): SellQuote | null {
  if (!view.yesPrice || view.lEff <= 0) return null;
  const amountMicro = Math.floor(amountTokens * 1e6);
  if (amountMicro <= 0) return null;
  const price = side === "yes" ? view.yesPrice : 1 - view.yesPrice;
  const fallback = (): SellQuote => {
    const expected = (amountMicro / 1e6) * price * (1 - SWAP_FEE) * 0.9;
    return {
      expectedOutUsdc: expected,
      minOutMicro: Math.max(1, Math.floor(expected * 1e6 * guard)),
    };
  };
  try {
    const buyOut = (usdcMicro: number): number =>
      estimateSwapOutput(
        view.reserveYes,
        view.reserveNo,
        view.lEff,
        Math.max(1, Math.floor(usdcMicro)),
        side,
      ).output;
    let lo = 0;
    let hi = Math.max(1, (amountMicro / Math.max(0.01, price)) * 3);
    if (!Number.isFinite(buyOut(hi)) || buyOut(hi) < amountMicro) {
      for (let i = 0; i < 6 && buyOut(hi) < amountMicro; i++) hi *= 2;
    }
    if (!Number.isFinite(buyOut(hi)) || buyOut(hi) < amountMicro) {
      return fallback();
    }
    for (let i = 0; i < 25; i++) {
      const mid = (lo + hi) / 2;
      if (buyOut(mid) < amountMicro) lo = mid;
      else hi = mid;
    }
    const usdcIn = hi; // gross USDC whose buy output == tokens sold
    const expected = (usdcIn / 1e6) * (1 - SWAP_FEE);
    if (!Number.isFinite(expected) || expected <= 0) return fallback();
    return {
      expectedOutUsdc: expected,
      minOutMicro: Math.max(1, Math.floor(expected * 1e6 * guard)),
    };
  } catch {
    return fallback();
  }
}

/** True when the error is the on-chain SlippageExceeded (6007). */
export function isSlippageError(err: unknown): boolean {
  const mapped = mapAnchorError(err);
  if (mapped && mapped.code === 6007) return true;
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes("SlippageExceeded") || msg.includes("0x1777");
}

/** Short address for display: first 4 + … + last 4. */
export function shortAddr(addr: string): string {
  return addr.length > 11
    ? `${addr.slice(0, 4)}…${addr.slice(-4)}`
    : addr;
}

export function formatTimeLeft(secondsLeft: number): string {
  if (secondsLeft <= 0) return "Ended";
  const d = Math.floor(secondsLeft / 86400);
  const h = Math.floor((secondsLeft % 86400) / 3600);
  const m = Math.floor((secondsLeft % 3600) / 60);
  if (d > 0) return `${d}d ${h}h left`;
  if (h > 0) return `${h}h ${m}m left`;
  return `${m}m left`;
}

export function formatUsdc(n: number): string {
  return n.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}
