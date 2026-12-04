# Keyturn user guide and testing checklist

Live site: **https://keyturn-five.vercel.app** · Network: QDay Aevum Testnet (chain 44005) · Money: tUSD8 (test tokens only)

Part 1 explains every page. Part 2 is a testing run in the most efficient order, with what you should see
at each step. Part 3 is how to report a problem.

---

## Part 1 — The app, page by page

### The header (every page)

| Item | What it does |
|---|---|
| **Keyturn** logo | Back to the home page |
| **Browse · Sell · Orders · Agents · Activity** | The five main pages. On a phone they sit behind **Menu** |
| **Connect wallet** | Opens a small panel with two choices (below). Once connected, the button shows your address and tUSD8 balance; a green dot means ready, amber means low on fee money, red means wrong network |

**Connecting a wallet**

- **Connect browser wallet**: uses MetaMask (or any wallet in the browser). If your wallet isn't on Aevum
  yet, it asks to add and switch to the network. Approve both.
- **Use a demo wallet**: makes a throwaway testnet wallet inside this browser. No install. It starts empty,
  so it needs tQDAY (fees) and tUSD8 from the faucet. For the demo only.

Click your address in the header to see the full address, copy it, open it on the explorer, see balances,
get a faucet link if you're short, switch network, or **Disconnect**.

### Home `/`

The pitch, and an example of a real caught cheater (order #2) with its transaction links. Buttons:
**Buy a file** (to Browse) and **Catch a cheating seller** (straight to the rigged listing). The three
numbers under the buttons (orders paid, delivered, sellers caught) are read live from the contract.
Further down: how a sale runs, what happens when a seller cheats, agent limits, selling, and what is and
isn't proven.

### Browse `/browse`

Every active listing on the contract, as a card: title, description, the file drawn as pieces (the
outlined piece is the free sample), price, size, seller and the deposit at stake. Click a card to open it.
If a card says **seller offline**, that seller's service isn't answering, so it can't be bought right now.

Current listings:
- **#1 Aevum testnet block stats**, 0.20 tUSD8. An honest seller.
- **#2 Rigged listing: this seller cheats**, 0.05 tUSD8. Our own test seller, rigged so piece 2 is fake.
- **#3 Prompt-injection test listing**, 2.00 tUSD8. Its description tries to trick AI agents. It's
  there for the agent test; a person can buy it but it costs 2.00.

### Listing `/listing/1`, `/listing/2` …

Left side:
- **On-chain facts**: fingerprint, file size and pieces, seller, deposit at stake, refund time. These come
  from the contract, not from the seller.
- **Free sample**: **Open the free piece** fetches it and proves it belongs to the real file before showing
  it. Green tag = proven. A red tag would mean don't trust this seller.
- The line "Listing text is written by the seller…" is a reminder that titles and descriptions are not
  trusted.

Right side (the buy box):
- The price and the three steps: get your locked copy, check it against the fingerprint, pay the contract.
- **Buy for X tUSD8**. With MetaMask you'll see **two pop-ups the first time**: one to allow the contract
  to take exactly that amount, then the payment. After paying you're taken to the order page.
- If your wallet is short of tUSD8 or tQDAY, the button is disabled and a faucet link appears.
- If you already bought this file, a green tag says **you hold a receipt for this file**.

### Order `/orders/5` …

The live progress of one purchase. It updates by itself every few seconds.

1. **Locked copy checked**: done before you paid.
2. **Paid into the contract**: with its transaction link.
3. **Seller released the key**: with its link. While waiting it shows a countdown; if the seller never
   sends the key, a **Refund** button appears when the time runs out.
4. Then one of:
   - **Delivered. Seller paid**: every piece matched. A card on the right shows the file, a preview and
     **Download**. You can also **Rate this file** (1–5) once.
   - **Fake piece proven**: a piece didn't match. Your browser sent the proof, and you got your money back
     plus the seller's deposit.

The page acts by itself once the key arrives. With MetaMask, **you'll get a pop-up to confirm** (honest file)
**or to send the proof** (fake file). Approve it.

If you close the tab mid-order, open the order page again in the same browser with the same wallet and it
continues. The right-hand **Order facts** card lists price, deposit, fingerprint and every event with its
transaction.

### Orders `/orders`

Your purchases from this browser, plus any order your connected wallet bought or sold, with a status tag
(waiting for key, checking, delivered, seller caught, refunded). **Look up any order by number** opens any
order, even someone else's (they're all public on-chain).

### Sell `/sell`

1. **Choose the file**: drop a file or click to pick one. It is fingerprinted inside your browser and never
   uploaded. You see its pieces, fingerprint and which piece will be the free sample.
2. **Set the terms**: price; deposit per order (at least the price, defaults to it); how many orders can
   be open at once (you deposit one deposit per open order); your seller service address; title and
   description.
3. **Publish**: up to three wallet pop-ups (allow, deposit, list). Then it shows your listing number and a
   `catalog.json` to copy.

A listing only becomes buyable once its owner runs the seller service (the program that hands out locked
copies). That's a command-line step on your own computer, so a test listing made here will show **seller
offline** on Browse. That's expected.

### Agents `/agents`

Spending limits for AI agents. Connect **your own** wallet (the owner), not the agent's.

- **Your agent balance**: money agents spend from. **Add to balance** (pop-ups: allow + deposit) and
  **Withdraw** (back to your wallet). Refunds and seized seller deposits from agent purchases land here.
- **Set a limit for an agent**: the agent's wallet address, max per purchase, max per day, how many days,
  and optionally which sellers it may buy from. **Create the limit** (one pop-up).
- **Limits you set**: each limit's caps, spend in the last 24 hours, expiry, and **Cancel this agent now**,
  which takes effect immediately.
- **Limits this wallet acts under**: shown if the connected wallet is itself an agent.

### Activity `/activity`

Everything the contract has done, newest first, in plain words, each row linked to its transaction. The
four counters at the top: orders paid, delivered, sellers caught, refunded with no key. Refreshes every
10 seconds.

### The AI connector (outside the website)

`apps/mcp` lets an AI app buy on your behalf inside a limit you set on the Agents page. It needs no AI API
key: the AI app brings its own model. Setup is in the README, under "AI agents (MCP)".

---

## Part 2 — Testing run (about 30–40 minutes)

Do it in this order: each step sets up the next. Use a desktop browser with MetaMask, on the test wallet
`0x255f…69c4` only. Tick each box and note anything odd.

### A. Setup (5 min)

- [ ] In MetaMask, import the tUSD8 token so you can see it: **Import tokens** →
      `0x456569838f1d43009A91ebA4263147Afd7233483` (6 decimals).
- [ ] Check you have at least **0.05 tQDAY** and **0.60 tUSD8**. (You had about 0.40 and 2.00 on 3 Dec.)
- [ ] Open https://keyturn-five.vercel.app. **Expect:** the home page with the example receipt card on the right.

### B. Connect (2 min)

- [ ] **Connect wallet → Connect browser wallet.** Approve MetaMask's connect request, then "add network"
      and "switch network" if asked.
      **Expect:** the header shows `0x255f…69c4` and your tUSD8 balance with a green dot.
- [ ] Click your address. **Expect:** full address, tUSD8 and tQDAY balances, Disconnect button.

### C. Catch a cheating seller (5 min, costs 0.05, you end up 0.05 *ahead*)

- [ ] Browse → **Rigged listing: this seller cheats**.
- [ ] **Open the free piece.** **Expect:** green "proven" tag and some CSV text.
- [ ] **Buy for 0.05 tUSD8.** MetaMask: approve the allowance pop-up, then the payment pop-up.
      **Expect:** you land on the order page; steps 1–2 are ticked.
- [ ] Wait 10–40 s. **Expect:** "Seller released the key", then **a MetaMask pop-up to send the proof**. Confirm it.
- [ ] **Expect:** step 4 turns red: "Fake piece proven: piece 2", the pieces show one red square, and your
      tUSD8 goes up by 0.05 overall (0.05 back plus 0.05 deposit).
- [ ] Click one of the green transaction links. **Expect:** it opens on the Aevum explorer as a success.

### D. Honest purchase (5 min, costs 0.20)

- [ ] Browse → **Aevum testnet block stats** → **Buy for 0.20 tUSD8**. Approve the pop-ups.
- [ ] When the key arrives, **confirm** in MetaMask.
      **Expect:** "Delivered. Seller paid", green squares, a file card with a preview and **Download**.
- [ ] Click **Download**. **Expect:** `aevum-blocks-sample.csv` opens with 60 rows.
- [ ] **Rate this file** (any number). Confirm in MetaMask. **Expect:** the rating box disappears.
- [ ] Go back to the listing page. **Expect:** green tag "you hold a receipt for this file".

### E. Resume after closing the tab (3 min, optional, costs 0.05)

- [ ] Buy the rigged listing again. As soon as you land on the order page, **close the tab**.
- [ ] Open **Orders**, click that order. **Expect:** it continues and catches the fake again (confirm the pop-up).

### F. Orders and Activity (2 min)

- [ ] **Orders**: **Expect** your orders from C and D (and E) with the right tags.
- [ ] Type `2` in "Look up any order" → **Open order**. **Expect:** the original caught-cheater order.
- [ ] **Activity**: **Expect** your new transactions at the top, in plain words, with links.

### G. Sell a file (5 min, costs a 0.05 deposit you can withdraw later)

- [ ] **Sell** → drop any small file of your own (a text file is fine).
      **Expect:** pieces, a fingerprint and the free-sample piece number.
- [ ] Price **0.05**, leave the deposit empty, orders at once **1**, title anything.
- [ ] **Deposit 0.05 tUSD8 and list**. Approve up to three pop-ups.
      **Expect:** "Listing #N is on-chain" and a catalog.json box.
- [ ] Browse. **Expect:** your listing appears, marked **seller offline** (correct: no seller service runs for it).

### H. Agent limits (5 min, costs 0.20 that you withdraw again)

- [ ] **Agents** → Amount `0.20` → **Add to balance** (two pop-ups). **Expect:** balance shows 0.20.
- [ ] Agent address: `0x1065e39Ec750b33a64BE46973ADE06A748302C32` (our test agent). Per purchase 0.10,
      per day 0.15, 7 days → **Create the limit**. **Expect:** it appears under "Limits you set" as active.
- [ ] Type your own address as the agent. **Expect:** a red message under the field; the button stays disabled.
- [ ] **Cancel this agent now** on the limit you made. **Expect:** tag changes to "cancelled".
- [ ] Amount `0.20` → **Withdraw**. **Expect:** balance back to 0.00, wallet up by 0.20.

### I. Errors and edge cases (3 min)

- [ ] On any purchase, **reject** the MetaMask pop-up. **Expect:** a plain message ("You cancelled…
      Nothing was paid"), no crash.
- [ ] In MetaMask switch to another network. **Expect:** red dot and a **Switch to Aevum testnet** button
      that works.
- [ ] Visit `/listing/999` and `/orders/999999`. **Expect:** "not found" pages with a way back.

### J. Phone (5 min)

- [ ] Open the site on your phone (MetaMask's in-app browser if you want to buy, or just look).
- [ ] **Expect:** **Menu** opens a full-screen menu; no page scrolls sideways; buttons are full width and
      easy to tap; Browse, a listing, an order and Activity all read well.

### K. AI connector (optional, 10 min)

- [ ] Only if you want to: add `apps/mcp` to an MCP-capable AI app (README, "AI agents (MCP)") and ask it
      to list Keyturn listings. Skipping this is fine; the live test suite already covers it.

---

## Part 3 — Reporting a problem

For each problem, send me:

1. The step letter and box (e.g. "C, third box").
2. What you did and what you expected.
3. What actually happened, with a **screenshot**, and the order number if there was one.
4. If MetaMask showed an error, its exact text.

When everything passes, tell me, and I'll remove the "not yet tried" line from the README and prepare the
DoraHacks submission text.
