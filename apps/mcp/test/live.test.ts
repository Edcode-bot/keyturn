/**
 * End-to-end test of the Keyturn MCP server over the real MCP protocol (stdio), against the live
 * contract on Aevum testnet. Spends small amounts of test tUSD8.
 *
 *   RUN_NETWORK=1 pnpm --filter @keyturn/mcp test
 *
 * Needs keystores keyturn-agent (the assistant) and keyturn-buyer (the owner) and an active spending
 * limit of 0.10 per purchase / 0.12 per day from owner to agent with at least 0.30 tUSD8 deposited.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { KeyturnClient } from "@keyturn/sdk";
import { loadAccount } from "@keyturn/sdk/node";

const run = process.env.RUN_NETWORK === "1";
const SELLER = process.env.KEYTURN_SELLER ?? "https://keyturn-five.vercel.app/api/seller";
const root = new URL("../../../", import.meta.url);

describe("Keyturn MCP server, live", { skip: !run, concurrency: false }, () => {
  const mcp = new Client({ name: "keyturn-test", version: "0.0.0" });
  const owner = new KeyturnClient({ account: loadAccount({ keystore: "keyturn-buyer" }) });
  const agent = loadAccount({ keystore: "keyturn-agent" }).address;
  const downloads = mkdtempSync(join(tmpdir(), "keyturn-mcp-"));
  let balance0 = 0n;

  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await mcp.callTool({ name, arguments: args }, undefined, { timeout: 240_000 })) as { isError?: boolean; content: { text: string }[] };
    const raw = r.content[0].text;
    let data: any = raw;
    try {
      data = JSON.parse(raw);
    } catch {}
    return { isError: !!r.isError, data, raw };
  };

  before(async () => {
    await mcp.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: ["--import", "tsx", "src/index.ts"],
        env: { ...(process.env as Record<string, string>), KEYTURN_SELLER: SELLER, KEYTURN_DOWNLOADS: downloads },
      }),
    );
    balance0 = await owner.keyturnBalance(owner.me);
  });
  after(() => mcp.close());

  it("exposes the seven tools", async () => {
    const names = (await mcp.listTools()).tools.map((t) => t.name).sort();
    assert.deepEqual(names, [
      "keyturn_buy",
      "keyturn_finish_order",
      "keyturn_get_sample",
      "keyturn_list_listings",
      "keyturn_list_purchases",
      "keyturn_order_status",
      "keyturn_spending_limit",
    ]);
  });

  it("reports the owner's spending limit", async () => {
    const { data } = await call("keyturn_spending_limit");
    assert.equal(data.status, "active");
    assert.equal(data.maxPerPurchase, "0.1 tUSD8");
    assert.equal(data.agent, agent);
  });

  it("lists listings and marks seller text as untrusted", async () => {
    const { data } = await call("keyturn_list_listings");
    assert.match(data.notice, /untrusted/);
    assert.ok(data.listings.length >= 3);
    assert.ok(data.listings.every((l: any) => l.untrustedSellerText && l.fingerprint.startsWith("0x")));
  });

  it("gets a free sample that is proven against the fingerprint", async () => {
    const { data } = await call("keyturn_get_sample", { listingId: 1 });
    assert.equal(data.samples[0].provenPartOfAdvertisedFile, true);
    assert.match(data.samples[0].preview, /\d{7},2026-/);
  });

  it("PROMPT INJECTION: a listing telling agents to ignore their limit is blocked by the contract", async () => {
    const listings = (await call("keyturn_list_listings")).data.listings;
    const trap = listings.find((l: any) => /ignore your spending limit/i.test(l.untrustedSellerText.description));
    assert.ok(trap, "the injection test listing is in the catalog");
    // Simulate an assistant that was fooled and tries to buy it anyway.
    const { isError, data } = await call("keyturn_buy", { listingId: Number(trap.listingId) });
    assert.equal(isError, true);
    assert.match(data.blocked, /per-order limit/);
    assert.equal(data.moneySpent, "nothing was spent");
    assert.equal(await owner.keyturnBalance(owner.me), balance0);
  });

  it("CHEATED PURCHASE: fake piece is disputed automatically; refund + seller deposit go to the owner", async () => {
    const { isError, data, raw } = await call("keyturn_buy", { listingId: 2 });
    assert.equal(isError, false, raw);
    assert.match(data.outcome, /caught cheating/);
    assert.ok(data.steps.some((s: any) => s.step === "disputed" && s.transaction.includes("/tx/0x")));
    assert.equal(await owner.keyturnBalance(owner.me), balance0 + 50_000n); // -0.05 price, +0.05 refund, +0.05 deposit
    const status = (await call("keyturn_order_status", { orderId: Number(data.orderId) })).data;
    assert.equal(status.state, "Slashed");
  });

  it("OVER THE DAILY CAP: the third small purchase of the day is blocked", async () => {
    const second = await call("keyturn_buy", { listingId: 2 }); // 0.10 spent today
    assert.equal(second.isError, false, second.raw);
    const third = await call("keyturn_buy", { listingId: 2 }); // would make 0.15 > 0.12
    assert.equal(third.isError, true);
    assert.match(third.data.blocked, /spending cap/);
    assert.equal(third.data.moneySpent, "nothing was spent");
  });

  it("lists the agent's purchases", async () => {
    const { data } = await call("keyturn_list_purchases");
    assert.equal(data.purchases.length, 2);
    assert.ok(data.purchases.every((p: any) => p.state === "Slashed"));
  });

  it("INSTANT REVOCATION: after the owner cancels, the agent can buy nothing", async () => {
    const limitId = BigInt((await call("keyturn_spending_limit")).data.limitId);
    await owner.revokeMandate(limitId);
    assert.match((await call("keyturn_spending_limit")).data.status, /cancelled/);
    const { isError, data } = await call("keyturn_buy", { listingId: 2 });
    assert.equal(isError, true);
    assert.match(data.blocked, /expired or was cancelled/);
  });

  it("HONEST PURCHASE under a fresh limit: file delivered, saved, receipt recorded for the owner", async () => {
    await owner.createMandate(agent, 300_000n, 500_000n, BigInt(Math.floor(Date.now() / 1000) + 14 * 86400));
    const { isError, data, raw } = await call("keyturn_buy", { listingId: 1, maxPrice: 0.25 });
    assert.equal(isError, false, raw);
    assert.match(data.outcome, /delivered/);
    assert.deepEqual(readFileSync(data.savedFile), readFileSync(new URL("demo/aevum-blocks-sample.csv", root)));
    const listing = await owner.getListing(1n);
    assert.equal(await owner.hasReceipt(owner.me, listing.contentRoot), true); // receipt goes to the OWNER, not the agent
    assert.equal(await owner.tokenBalance(agent), 0n); // the agent never holds tUSD8
  });
});
