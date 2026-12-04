#!/usr/bin/env node
/**
 * Keyturn MCP server (stdio). Add it to any MCP-capable AI app. It needs no AI API key: the app brings its own model.
 *
 * Env:
 *   AGENT_PRIVATE_KEY  or  KEYTURN_AGENT_KEYSTORE (Foundry keystore name, default "keyturn-agent")
 *   KEYTURN_SELLER     seller service URL (default: the hosted demo seller)
 *   KEYTURN_MANDATE    spending-limit id to use (default: the newest active one for this agent)
 *   KEYTURN_DOWNLOADS  where bought files are saved (default: ~/Keyturn)
 *
 * The agent wallet needs only a little tQDAY for fees. It never holds the owner's tUSD8.
 */
import { homedir } from "node:os";
import { join } from "node:path";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadAccount } from "@keyturn/sdk/node";
import { createKeyturnMcp } from "./server";

const account = loadAccount({ privateKeyEnv: "AGENT_PRIVATE_KEY", keystore: process.env.KEYTURN_AGENT_KEYSTORE ?? "keyturn-agent" });
const { server, agent } = createKeyturnMcp({
  account,
  sellerUrl: process.env.KEYTURN_SELLER ?? "https://keyturn-five.vercel.app/api/seller",
  downloads: process.env.KEYTURN_DOWNLOADS ?? join(homedir(), "Keyturn"),
  mandateId: process.env.KEYTURN_MANDATE ? BigInt(process.env.KEYTURN_MANDATE) : undefined,
});

await server.connect(new StdioServerTransport());
console.error(`keyturn MCP server ready (agent ${agent})`); // stderr: stdout carries the protocol
