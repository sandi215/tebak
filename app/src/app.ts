// Tebak — app UI (no framework, plain DOM).
//
// Sections: burner wallet card, live markets (trade inline), create-market
// form, portfolio + claim, resolved markets. All copy is English; all money
// is devnet mUSDC (play money, no value). Resolution is manual by the market
// creator — the pm-AMM has no oracle yet — and the UI says so plainly.
import { PublicKey } from "@solana/web3.js";
import type { PmAmmClient } from "@pm-amm/sdk";
import { getConnection, getReadOnlyClient, getSigningClient } from "./chain";
import {
  CREATE_MARKET_MIN_SOL,
  EXPLORER_ACCOUNT,
  EXPLORER_TX,
  POLL_MS,
} from "./config";
import {
  getBurnerBalances,
  loadBurnerKeypair,
  requestFaucet,
  resetBurnerKeypair,
  type BurnerBalances,
} from "./wallet/burner";
import {
  fetchMarketRows,
  fetchPositions,
  type MarketRow,
  type Position,
} from "./markets/store";
import {
  DEFAULT_GUARD,
  RETRY_GUARD,
  formatTimeLeft,
  formatUsdc,
  isSlippageError,
  quoteBuy,
  quoteSell,
  shortAddr,
} from "./trade/quotes";

const $ = (sel: string) => document.querySelector(sel) as HTMLElement;
const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

interface State {
  conn: ReturnType<typeof getConnection>;
  readClient: PmAmmClient;
  keypair: ReturnType<typeof loadBurnerKeypair>;
  balances: BurnerBalances;
  live: MarketRow[];
  resolved: MarketRow[];
  positions: Map<string, Position>;
  loading: boolean;
  walletMsg: string;
  statusByMarket: Map<string, string>;
  /** Draft amounts per market, kept across list re-renders. */
  drafts: Map<string, string>;
  busy: Set<string>;
}

const state: State = {
  conn: getConnection(),
  readClient: getReadOnlyClient(getConnection()),
  keypair: loadBurnerKeypair(),
  balances: { sol: 0, musdc: 0 },
  live: [],
  resolved: [],
  positions: new Map(),
  loading: true,
  walletMsg: "",
  statusByMarket: new Map(),
  drafts: new Map(),
  busy: new Set(),
};

function signingClient(): PmAmmClient {
  return getSigningClient(state.conn, state.keypair);
}

function marketCard(row: MarketRow): string {
  const v = row.view;
  const yesPct =
    v.yesPrice === null ? "—" : `${(v.yesPrice * 100).toFixed(1)}%`;
  const noPct =
    v.yesPrice === null ? "—" : `${((1 - v.yesPrice) * 100).toFixed(1)}%`;
  const pos = state.positions.get(v.pda);
  const isCreator =
    v.authority === state.keypair.publicKey.toBase58();
  const draft = state.drafts.get(v.pda) ?? "5";
  const status = state.statusByMarket.get(v.pda) ?? "";
  const busy = state.busy.has(v.pda);
  const canTrade = !busy && state.balances.musdc > 0;
  const ended = v.secondsLeft <= 0;

  const holdings =
    pos && (pos.yes > 0 || pos.no > 0)
      ? `<p class="holdings">You hold: <b>${pos.yes.toFixed(2)} YES</b> · <b>${pos.no.toFixed(2)} NO</b></p>`
      : "";

  const sellBtns =
    pos && (pos.yes > 0 || pos.no > 0)
      ? `<div class="row">
          ${pos.yes > 0 ? `<button data-act="sell-yes" data-pda="${v.pda}" ${busy ? "disabled" : ""}>Sell YES (${pos.yes.toFixed(2)})</button>` : ""}
          ${pos.no > 0 ? `<button data-act="sell-no" data-pda="${v.pda}" ${busy ? "disabled" : ""}>Sell NO (${pos.no.toFixed(2)})</button>` : ""}
        </div>`
      : "";

  const resolveBtns =
    isCreator && ended
      ? `<div class="row resolve">
          <span class="label">You created this market — resolve it:</span>
          <button data-act="resolve-yes" data-pda="${v.pda}" ${busy ? "disabled" : ""}>Resolve YES</button>
          <button data-act="resolve-no" data-pda="${v.pda}" ${busy ? "disabled" : ""}>Resolve NO</button>
        </div>`
      : "";

  return `<article class="market" data-pda="${v.pda}">
    <h3>${esc(v.question)}</h3>
    <div class="odds">
      <span class="yes">YES ${yesPct}</span>
      <span class="no">NO ${noPct}</span>
      <span class="time">${formatTimeLeft(v.secondsLeft)}</span>
    </div>
    <p class="meta">Creator ${shortAddr(v.authority)} · ends ${new Date(v.endTs * 1000).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}${v.poolValueUsdc ? ` · pool ≈ ${formatUsdc(v.poolValueUsdc)} mUSDC` : ""}</p>
    ${holdings}
    <div class="row trade">
      <label>mUSDC <input type="number" min="0.1" step="0.1" inputmode="decimal" value="${esc(draft)}" data-draft="${v.pda}" ${busy ? "disabled" : ""}></label>
      <button class="buy-yes" data-act="buy-yes" data-pda="${v.pda}" ${canTrade ? "" : "disabled"}>Buy YES</button>
      <button class="buy-no" data-act="buy-no" data-pda="${v.pda}" ${canTrade ? "" : "disabled"}>Buy NO</button>
    </div>
    ${sellBtns}
    ${resolveBtns}
    ${status ? `<p class="status">${status}</p>` : ""}
  </article>`;
}

function resolvedCard(row: MarketRow): string {
  const v = row.view;
  const outcome =
    v.winningSide === 1 ? "YES won" : v.winningSide === 2 ? "NO won" : "Unresolved";
  const pos = state.positions.get(v.pda);
  const winning =
    v.winningSide === 1 ? (pos?.yes ?? 0) : v.winningSide === 2 ? (pos?.no ?? 0) : 0;
  const status = state.statusByMarket.get(v.pda) ?? "";
  const busy = state.busy.has(v.pda);
  return `<article class="market resolved">
    <h3>${esc(v.question)}</h3>
    <p class="outcome ${v.winningSide === 1 ? "yes" : v.winningSide === 2 ? "no" : ""}">${outcome}</p>
    <p class="meta">Resolved by ${shortAddr(v.authority)} · ended ${new Date(v.endTs * 1000).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</p>
    ${winning > 0 ? `<p class="holdings">You hold ${winning.toFixed(2)} winning tokens — 1 mUSDC each.</p>
    <button data-act="claim" data-pda="${v.pda}" ${busy ? "disabled" : ""}>Claim ${formatUsdc(winning)} mUSDC</button>` : ""}
    ${status ? `<p class="status">${status}</p>` : ""}
  </article>`;
}

function render(): void {
  const app = $("#app");
  const pubkey = state.keypair.publicKey.toBase58();
  app.innerHTML = `
  <header>
    <h1>Tebak</h1>
    <p class="tagline">Prediction markets on Solana devnet. Play money, real AMM.</p>
    <p class="devnet-badge">DEVNET ONLY — test USDC, no real value</p>
  </header>
  <main>
    <section id="wallet" class="card">
      <h2>Your burner wallet</h2>
      <p class="addr"><a href="${EXPLORER_ACCOUNT(pubkey)}" target="_blank" rel="noopener">${shortAddr(pubkey)}</a>
      <button class="linklike" data-act="copy-addr">Copy</button></p>
      <p class="balances"><b>${formatUsdc(state.balances.musdc)} mUSDC</b> · <b>${state.balances.sol.toFixed(3)} SOL</b></p>
      <p class="notice">A throwaway wallet made in this browser and stored only here. Devnet only — never use it with real funds.</p>
      <div class="row">
        <button data-act="faucet">Get test funds</button>
        <button data-act="refresh-bal" class="secondary">Refresh balance</button>
        <button data-act="new-wallet" class="secondary">New wallet</button>
      </div>
      ${state.walletMsg ? `<p class="status">${esc(state.walletMsg)}</p>` : ""}
    </section>

    <section id="markets">
      <h2>Live markets ${state.loading ? "(loading…)" : `(${state.live.length})`}</h2>
      ${state.loading && state.live.length === 0 ? `<p class="notice">Loading markets from devnet…</p>` : ""}
      ${!state.loading && state.live.length === 0 ? `<p class="notice">No live markets right now — create one below and be the first.</p>` : ""}
      <div id="market-list">${state.live.map(marketCard).join("")}</div>
    </section>

    <section id="create" class="card">
      <h2>Create a market</h2>
      <p class="notice">Anyone can create a market. You become its resolver: after it ends, you decide YES or NO. There is no oracle yet — resolution is manual, and the resolver, outcome and end time are all visible on-chain.</p>
      <form id="create-form">
        <label>Question (1–64 characters)
          <input id="cq" type="text" maxlength="64" required placeholder="Will SOL close above $200 on 5 Dec?">
        </label>
        <label>Duration
          <select id="cdur">
            <option value="3600">1 hour</option>
            <option value="86400" selected>1 day</option>
            <option value="259200">3 days</option>
            <option value="432000">5 days</option>
          </select>
        </label>
        <label>Starting YES price
          <select id="cprice">
            <option value="5000" selected>50% (even odds)</option>
            <option value="3000">30%</option>
            <option value="7000">70%</option>
            <option value="2000">20%</option>
            <option value="8000">80%</option>
          </select>
        </label>
        <label>Starting liquidity (mUSDC)
          <input id="cliq" type="number" min="1" step="1" value="10" required>
        </label>
        <button type="submit">Create market</button>
      </form>
      <p class="status" id="create-status"></p>
    </section>

    <section id="portfolio" class="card">
      <h2>Your positions</h2>
      ${state.positions.size === 0 ? `<p class="notice">No positions yet. Buy YES or NO on a live market above.</p>` : ""}
      ${[...state.positions.entries()]
        .map(([pda, pos]) => {
          const row = [...state.live, ...state.resolved].find((r) => r.view.pda === pda);
          const q = row ? esc(row.view.question) : shortAddr(pda);
          return `<p class="holding-row"><b>${q}</b><br>YES ${pos.yes.toFixed(2)} · NO ${pos.no.toFixed(2)}</p>`;
        })
        .join("")}
      <p class="notice">Winners claim 1 mUSDC per winning token after a market resolves — see the resolved markets below.</p>
    </section>

    <section id="resolved">
      <h2>Resolved markets</h2>
      ${state.resolved.length === 0 ? `<p class="notice">Nothing resolved yet.</p>` : state.resolved.slice(-10).reverse().map(resolvedCard).join("")}
    </section>
  </main>
  <footer>
    <p>Solana Perps &amp; Prediction Markets Hackathon · Dec 2026 · devnet only, $0</p>
    <p>Engine: pm-AMM program <a href="${EXPLORER_ACCOUNT("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y")}" target="_blank" rel="noopener">GV1F…TwN16y</a> · 2% swap fee · resolution is manual per market creator (no oracle yet).</p>
  </footer>`;
  bindEvents();
}

function setMarketStatus(pda: string, html: string): void {
  state.statusByMarket.set(pda, html);
  render();
}

async function refreshAll(): Promise<void> {
  try {
    const { live, resolved } = await fetchMarketRows(state.readClient);
    state.live = live;
    state.resolved = resolved;
    state.positions = await fetchPositions(
      state.conn,
      state.keypair.publicKey,
      [...live, ...resolved],
    );
    state.loading = false;
  } catch (e) {
    state.loading = false;
    console.error("market refresh failed", e);
  }
  render();
}

async function refreshBalances(): Promise<void> {
  state.balances = await getBurnerBalances(
    state.conn,
    state.keypair.publicKey,
  );
}

async function doTrade(
  pda: string,
  kind: "buy-yes" | "buy-no" | "sell-yes" | "sell-no",
): Promise<void> {
  const row = state.live.find((r) => r.view.pda === pda);
  if (!row) return;
  const isBuy = kind.startsWith("buy");
  const side = kind.endsWith("yes") ? "yes" : ("no" as "yes" | "no");
  const amount = parseFloat(state.drafts.get(pda) ?? "5");
  const pos = state.positions.get(pda);
  if (isBuy && (!Number.isFinite(amount) || amount <= 0)) {
    setMarketStatus(pda, "Enter an amount above 0.");
    return;
  }
  if (!isBuy) {
    const held = side === "yes" ? (pos?.yes ?? 0) : (pos?.no ?? 0);
    if (held <= 0) {
      setMarketStatus(pda, `You hold no ${side.toUpperCase()} tokens to sell.`);
      return;
    }
  }
  state.busy.add(pda);
  render();
  const client = signingClient();
  const marketPk = new PublicKey(pda);
  const attempt = async (guard: number): Promise<string> => {
    if (isBuy) {
      const q = quoteBuy(row.view, side, amount, guard);
      if (!q) throw new Error("Could not price this trade — try again in a moment.");
      setMarketStatus(
        pda,
        `Buying… quote ≈ ${q.expectedOut.toFixed(2)} ${side.toUpperCase()} for ${formatUsdc(amount)} mUSDC (estimate).`,
      );
      return client.send.swap(
        marketPk,
        side === "yes" ? "usdcToYes" : "usdcToNo",
        Math.floor(amount * 1e6),
        q.minOutMicro,
      );
    }
    const held = side === "yes" ? (pos?.yes ?? 0) : (pos?.no ?? 0);
    const q = quoteSell(row.view, side, held, guard);
    if (!q) throw new Error("Could not price this sale — try again in a moment.");
    setMarketStatus(
      pda,
      `Selling ${held.toFixed(2)} ${side.toUpperCase()}… quote ≈ ${formatUsdc(q.expectedOutUsdc)} mUSDC (estimate).`,
    );
    return client.send.swap(
      marketPk,
      side === "yes" ? "yesToUsdc" : "noToUsdc",
      Math.floor(held * 1e6),
      q.minOutMicro,
    );
  };
  try {
    let sig: string;
    try {
      sig = await attempt(DEFAULT_GUARD);
    } catch (e) {
      if (!isSlippageError(e)) throw e;
      console.warn("swap hit SlippageExceeded, retrying once with a looser guard", e);
      setMarketStatus(pda, "First attempt hit the slippage guard — retrying once with a wider guard…");
      sig = await attempt(RETRY_GUARD);
    }
    setMarketStatus(
      pda,
      `Done — <a href="${EXPLORER_TX(sig)}" target="_blank" rel="noopener">view transaction</a>.`,
    );
    await refreshBalances();
    await refreshAll();
  } catch (e) {
    console.error("trade failed", e);
    setMarketStatus(
      pda,
      `Trade failed: ${esc(e instanceof Error ? e.message : String(e))}`,
    );
  } finally {
    state.busy.delete(pda);
    render();
  }
}

async function doResolve(pda: string, side: "yes" | "no"): Promise<void> {
  state.busy.add(pda);
  render();
  try {
    const sig = await signingClient().send.resolveMarket(
      new PublicKey(pda),
      side,
    );
    setMarketStatus(
      pda,
      `Resolved ${side.toUpperCase()} — <a href="${EXPLORER_TX(sig)}" target="_blank" rel="noopener">view transaction</a>.`,
    );
    await refreshAll();
  } catch (e) {
    setMarketStatus(
      pda,
      `Resolve failed: ${esc(e instanceof Error ? e.message : String(e))}`,
    );
  } finally {
    state.busy.delete(pda);
    render();
  }
}

async function doClaim(pda: string): Promise<void> {
  state.busy.add(pda);
  render();
  try {
    const sig = await signingClient().send.claimWinnings(new PublicKey(pda));
    setMarketStatus(
      pda,
      `Claimed — <a href="${EXPLORER_TX(sig)}" target="_blank" rel="noopener">view transaction</a>.`,
    );
    await refreshBalances();
    await refreshAll();
  } catch (e) {
    setMarketStatus(
      pda,
      `Claim failed: ${esc(e instanceof Error ? e.message : String(e))}`,
    );
  } finally {
    state.busy.delete(pda);
    render();
  }
}

function bindEvents(): void {
  document.querySelectorAll<HTMLInputElement>("[data-draft]").forEach((el) => {
    el.addEventListener("input", () => {
      state.drafts.set(el.dataset.draft!, el.value);
    });
  });
  document.querySelectorAll<HTMLElement>("[data-act]").forEach((el) => {
    el.addEventListener("click", async () => {
      const act = el.dataset.act!;
      const pda = el.dataset.pda;
      if (act === "copy-addr") {
        await navigator.clipboard
          .writeText(state.keypair.publicKey.toBase58())
          .catch(() => undefined);
        state.walletMsg = "Address copied.";
        render();
      } else if (act === "faucet") {
        state.walletMsg = "Asking the faucet for 1,000 mUSDC…";
        render();
        const res = await requestFaucet(state.keypair.publicKey);
        state.walletMsg = res.message;
        if (res.ok) {
          await refreshBalances();
          if (state.balances.sol < 0.01) {
            // The faucet's SOL drip reserve is empty at times (it returned
            // sol: 0 on 1 Dec 2026) — without SOL no transaction can be sent.
            state.walletMsg +=
              " The faucet gave no SOL this time (its SOL reserve is empty) — get free devnet SOL at faucet.solana.com, then tap “Refresh balance”.";
          }
        }
        render();
      } else if (act === "refresh-bal") {
        await refreshBalances();
        state.walletMsg = "Balances refreshed.";
        render();
      } else if (act === "new-wallet") {
        if (!window.confirm("Create a new burner wallet? The old one (and its funds) will be discarded.")) return;
        state.keypair = resetBurnerKeypair();
        state.positions = new Map();
        await refreshBalances();
        state.walletMsg = "New wallet created — tap “Get test funds” to fund it.";
        render();
      } else if (pda && ["buy-yes", "buy-no", "sell-yes", "sell-no"].includes(act)) {
        await doTrade(pda, act as "buy-yes" | "buy-no" | "sell-yes" | "sell-no");
      } else if (pda && act === "resolve-yes") {
        await doResolve(pda, "yes");
      } else if (pda && act === "resolve-no") {
        await doResolve(pda, "no");
      } else if (pda && act === "claim") {
        await doClaim(pda);
      }
    });
  });
  const form = $("#create-form") as HTMLFormElement | null;
  form?.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const q = ($("#cq") as HTMLInputElement).value.trim();
    const dur = parseInt(($("#cdur") as HTMLSelectElement).value, 10);
    const priceBps = parseInt(($("#cprice") as HTMLSelectElement).value, 10);
    const liq = parseFloat(($("#cliq") as HTMLInputElement).value);
    const statusEl = $("#create-status");
    const setStatus = (s: string) => {
      if (statusEl) statusEl.textContent = s;
    };
    if (new TextEncoder().encode(q).length < 1 || new TextEncoder().encode(q).length > 64) {
      setStatus("Question must be 1–64 characters.");
      return;
    }
    if (dur < 360) {
      // The chain takes endTs from the client's clock; on-chain clock skew
      // rejects exactly-300s markets with InvalidDuration — 360s is the
      // safe floor (verified 1 Dec 2026).
      setStatus("Duration must be at least 6 minutes.");
      return;
    }
    if (!Number.isFinite(liq) || liq < 1) {
      setStatus("Starting liquidity must be at least 1 mUSDC.");
      return;
    }
    if (liq > state.balances.musdc) {
      setStatus(`You only have ${formatUsdc(state.balances.musdc)} mUSDC — lower the liquidity or tap “Get test funds”.`);
      return;
    }
    if (state.balances.sol < CREATE_MARKET_MIN_SOL) {
      setStatus(
        `Not enough SOL for market rent (need ~${CREATE_MARKET_MIN_SOL} SOL, you have ${state.balances.sol.toFixed(3)}). Tap “Get test funds” — the faucet also drips SOL — and try again.`,
      );
      return;
    }
    setStatus("Creating market…");
    try {
      const created = await signingClient().send.createMarket({
        name: q,
        durationSecs: dur,
        initialPriceBps: priceBps,
        depositUsdc: liq,
      });
      setStatus(`Market created!`);
      state.statusByMarket.set(
        created.marketPda,
        `Market created — <a href="${EXPLORER_TX(created.signature)}" target="_blank" rel="noopener">view transaction</a>.`,
      );
      await refreshBalances();
      await refreshAll();
    } catch (e) {
      setStatus(`Create failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  });
}

export async function startApp(): Promise<void> {
  render();
  await refreshBalances();
  if (state.balances.musdc === 0 && state.balances.sol < 0.01) {
    state.walletMsg =
      "New wallet — tap “Get test funds” for 1,000 mUSDC + SOL (free, devnet only).";
  }
  render();
  await refreshAll();
  // Poll the market list; pause while the tab is hidden (public devnet
  // RPC rate-limits, and background tabs do not need fresh prices).
  setInterval(() => {
    if (document.hidden) return;
    if ((document.activeElement as HTMLElement | null)?.tagName === "INPUT") return;
    void refreshAll();
  }, POLL_MS);
}
