// Tebak — market reads + portfolio reads (batched, rate-limit friendly).
//
// One getProgramAccounts call lists every market; positions come from a
// single getParsedTokenAccountsByOwner call mapped by mint. Individual
// market refetches use Anchor's fetchMultiple (one RPC call for many PDAs).
import type { Connection } from "@solana/web3.js";
import { PublicKey } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import type { MarketAccount, PmAmmClient } from "@pm-amm/sdk";
import { MARKET_DATA_SIZE } from "../config";
import { toMarketView, type MarketView } from "../trade/quotes";

export interface MarketRow {
  pda: PublicKey;
  account: MarketAccount;
  view: MarketView;
}

export function sortLiveFirst(rows: MarketRow[]): MarketRow[] {
  return [...rows].sort((a, b) => a.view.endTs - b.view.endTs);
}

/** All binary markets, split into live (tradable) and resolved. */
export async function fetchMarketRows(
  client: PmAmmClient,
): Promise<{ live: MarketRow[]; resolved: MarketRow[] }> {
  const nowSec = Math.floor(Date.now() / 1000);
  const all = await client.fetchAllMarkets(MARKET_DATA_SIZE);
  const live: MarketRow[] = [];
  const resolved: MarketRow[] = [];
  for (const { publicKey, account } of all) {
    const view = toMarketView(publicKey, account, nowSec);
    const row = { pda: publicKey, account, view };
    if (account.resolved || Number(account.endTs.toString()) <= nowSec) {
      resolved.push(row);
    } else {
      live.push(row);
    }
  }
  return { live: sortLiveFirst(live), resolved: sortLiveFirst(resolved) };
}

/** Batched refetch of specific markets (one RPC call via fetchMultiple). */
export async function fetchMarketsBatch(
  client: PmAmmClient,
  pdas: PublicKey[],
): Promise<Map<string, MarketView>> {
  const out = new Map<string, MarketView>();
  if (pdas.length === 0) return out;
  const nowSec = Math.floor(Date.now() / 1000);
  try {
    const accounts = await client.program.account.market.fetchMultiple(pdas);
    accounts.forEach((acc, i) => {
      if (acc) out.set(pdas[i].toBase58(), toMarketView(pdas[i], acc, nowSec));
    });
    return out;
  } catch {
    // Fallback: individual reads (slower, but keeps the app working).
    for (const pda of pdas) {
      try {
        const acc = await client.fetchMarket(pda);
        if (acc) out.set(pda.toBase58(), toMarketView(pda, acc, nowSec));
      } catch {
        /* skip */
      }
    }
    return out;
  }
}

export interface Position {
  pda: string;
  yes: number;
  no: number;
}

/**
 * YES/NO holdings for one wallet across all markets, from a single
 * getParsedTokenAccountsByOwner call (mapped by mint).
 */
export async function fetchPositions(
  connection: Connection,
  owner: PublicKey,
  rows: MarketRow[],
): Promise<Map<string, Position>> {
  const byMint = new Map<string, number>();
  try {
    const { value } = await connection.getParsedTokenAccountsByOwner(owner, {
      programId: TOKEN_PROGRAM_ID,
    });
    for (const { account } of value) {
      const info = account.data.parsed?.info as
        | { mint?: string; tokenAmount?: { uiAmount?: number | null } }
        | undefined;
      if (!info?.mint) continue;
      const amt = info.tokenAmount?.uiAmount ?? 0;
      if (amt > 0) byMint.set(info.mint, amt);
    }
  } catch {
    return new Map();
  }
  const out = new Map<string, Position>();
  for (const row of rows) {
    const yes = byMint.get(row.view.yesMint) ?? 0;
    const no = byMint.get(row.view.noMint) ?? 0;
    if (yes > 0 || no > 0) {
      out.set(row.view.pda, { pda: row.view.pda, yes, no });
    }
  }
  return out;
}
