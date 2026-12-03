import Link from "next/link";
import { config } from "@keyturn/sdk";
import { Pieces, Stepper, TxLink } from "@/components/ui";
import { LiveFacts } from "@/components/LiveFacts";

// Real transactions from order #2 on Aevum testnet (see deployments/aevum-testnet.json).
const ORDER2 = {
  pay: "0x4f9ce9dd7d554f5330be4c240a3c7e386958fe4615fec55e92e0f0d01425d443",
  reveal: "0xc30f70e72da976d10ed31e52f211b4f51dec4de56195149849a95321b874d330",
  dispute: "0x990d0f01727f34fe613bb3409ff5b87bdcf5d13c9966594f256d5c4bd3ceb4eb",
};
const { symbol } = config.stablecoin;

export default function Home() {
  return (
    <>
      <section className="hero">
        <div className="wrap hero-grid">
          <div className="hero-copy" data-enter>
            <p className="eyebrow">Stablecoin checkout for digital goods</p>
            <h1 className="display">
              The payment completes only when <span className="accent">delivery is proven.</span>
            </h1>
            <p className="lede">
              Keyturn is a {symbol} checkout for files, data and code, for people and AI agents. Your money waits in a contract until the
              seller&rsquo;s key opens exactly the file that was advertised. A fake costs the seller their deposit. No judge decides.
            </p>
            <div className="row">
              <Link className="btn" href="/browse">
                Buy a file
              </Link>
              <Link className="btn ghost" href="/listing/2">
                Catch a cheating seller
              </Link>
            </div>
            <LiveFacts />
          </div>

          <div className="receipt" data-enter-card>
            <div className="spread">
              <strong>Order #2</strong>
              <span className="tag bad">seller caught</span>
            </div>
            <Pieces count={4} bad={2} ok large />
            <Stepper
              steps={[
                { state: "done", title: "Locked copy checked", detail: "4 pieces match the listing's fingerprint." },
                { state: "done", title: `0.20 ${symbol} paid into the contract`, tx: ORDER2.pay },
                { state: "done", title: "Seller released the key", tx: ORDER2.reveal },
                { state: "bad", title: "Piece 3 was fake", detail: "The contract checked that one piece itself and paid out.", tx: ORDER2.dispute },
              ]}
            />
            <div className="receipt-foot">
              <span>Refund 0.20 + seller deposit 0.20</span>
              <strong>0.40 {symbol}</strong>
            </div>
          </div>
        </div>
      </section>

      <section className="section paper how" id="how">
        <div className="wrap">
          <div className="section-head">
            <p className="eyebrow">How a sale runs</p>
            <h2 className="h2">Four steps. The contract holds the money through all of them.</h2>
          </div>
          <div className="grid-4">
            <div className="card">
              <span className="n">01 LOCK</span>
              <div className="viz">
                <Pieces count={6} locked />
              </div>
              <h3 className="h3">The seller locks the file</h3>
              <p className="muted">It is split into pieces and scrambled with a fresh key. Its fingerprint goes on-chain with a deposit.</p>
            </div>
            <div className="card">
              <span className="n">02 INSPECT</span>
              <div className="viz">
                <Pieces count={6} locked free={[3]} />
              </div>
              <h3 className="h3">The buyer inspects for free</h3>
              <p className="muted">The locked copy costs nothing. Free sample pieces open, each proven to belong to the real file.</p>
            </div>
            <div className="card">
              <span className="n">03 PAY</span>
              <div className="viz">
                <span className="chip">buyer</span>
                <span className="arrow">→</span>
                <span className="chip on">contract</span>
                <span className="arrow">→</span>
                <span className="chip">seller</span>
              </div>
              <h3 className="h3">The buyer pays the contract</h3>
              <p className="muted">Not the seller. The seller must hand the key to the contract. No key by the deadline, full refund.</p>
            </div>
            <div className="card">
              <span className="n">04 PROVE</span>
              <div className="viz">
                <Pieces count={6} ok bad={4} />
              </div>
              <h3 className="h3">The file checks itself</h3>
              <p className="muted">The buyer&rsquo;s app opens every piece in seconds. All match: the seller is paid. One fake: refund plus the deposit.</p>
            </div>
          </div>
        </div>
      </section>

      <section className="section" id="proof">
        <div className="wrap split" style={{ alignItems: "center" }}>
          <div className="stack-l">
            <div className="section-head" style={{ marginBottom: 0 }}>
              <p className="eyebrow">When a seller cheats</p>
              <h2 className="h2">One bad piece is the whole case.</h2>
              <p className="lede">
                In order #2 the seller scrambled garbage into piece 3. The buyer&rsquo;s app sent that single 1,024-byte piece to the contract. The
                contract unlocked it with the seller&rsquo;s own key, saw it did not match the fingerprint, and paid the buyer in the same transaction.
              </p>
            </div>
            <div className="row">
              <Link className="btn" href="/listing/2">
                Try it on the rigged listing
              </Link>
              <TxLink hash={ORDER2.dispute} label="Read the dispute transaction" />
            </div>
          </div>
          <div className="card stack">
            <Pieces count={4} ok bad={2} large />
            <div className="ledger">
              <div>
                <span className="muted">Proof size</span>
                <span>1 piece + 2 hashes</span>
              </div>
              <div>
                <span className="muted">Checked by</span>
                <span>the contract</span>
              </div>
              <div>
                <span className="muted">Refund to buyer</span>
                <span>0.20 {symbol}</span>
              </div>
              <div>
                <span className="muted">Seller deposit to buyer</span>
                <span className="accent">+0.20 {symbol}</span>
              </div>
              <div>
                <span className="muted">A false claim</span>
                <span>reverts, costs the claimer gas</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="section" id="agents">
        <div className="wrap split" style={{ alignItems: "center" }}>
          <div className="card stack" style={{ gap: 20 }}>
            <div className="spread">
              <strong>Research agent</strong>
              <span className="tag good">active</span>
            </div>
            <dl className="facts">
              <dt>Per purchase</dt>
              <dd className="num">up to 0.30 {symbol}</dd>
              <dt>Per day</dt>
              <dd className="num">up to 0.50 {symbol}</dd>
              <dt>Expires</dt>
              <dd>in 7 days</dd>
              <dt>Can withdraw</dt>
              <dd>never</dd>
            </dl>
            <div className="stack" style={{ gap: 8 }}>
              <div className="spread small">
                <span className="muted">Spent today</span>
                <span className="num">0.20 of 0.50</span>
              </div>
              <div className="meter">
                <i style={{ width: "40%" }} />
              </div>
            </div>
            <Link className="btn danger wide" href="/agents">
              Cancel this agent
            </Link>
          </div>
          <div className="stack-l">
            <div className="section-head" style={{ marginBottom: 0 }}>
              <p className="eyebrow">For AI agents</p>
              <h2 className="h2">An agent can pay. It cannot overspend.</h2>
              <p className="lede">
                Give an assistant a spending limit: a cap per purchase, a cap per day, an end date. The agent&rsquo;s key holds only fee money. The
                contract enforces every limit, so text in a listing cannot talk an agent past them. Refunds return to you. One transaction cancels it.
              </p>
            </div>
            <div className="row">
              <Link className="btn" href="/agents">
                Set a spending limit
              </Link>
            </div>
          </div>
        </div>
      </section>

      <section className="section" id="sellers">
        <div className="wrap split" style={{ alignItems: "center" }}>
          <div className="stack-l">
            <div className="section-head" style={{ marginBottom: 0 }}>
              <p className="eyebrow">For sellers</p>
              <h2 className="h2">Sell from your own machine. Keep 99%.</h2>
              <p className="lede">
                Keyturn is a payment tool, not a shop. Your file stays on your server. The seller service hands each buyer their own locked copy and
                releases the key once the chain shows they paid. It needs no database. The fee is 1% of completed sales.
              </p>
            </div>
            <div className="row">
              <Link className="btn" href="/sell">
                List a file
              </Link>
              <a className="btn ghost" href="https://github.com/Edcode-bot/keyturn" target="_blank" rel="noreferrer">
                Read the source ↗
              </a>
            </div>
          </div>
          <pre className="code" aria-label="Terminal: running the seller service and the buying agent">
            <span className="c"># seller: serve locked copies, release keys</span>
            {"\n"}$ pnpm seller{"\n"}
            <span className="g">Keyturn seller service on :8787</span>
            {"\n\n"}
            <span className="c"># buyer or agent: check, pay, open</span>
            {"\n"}$ pnpm keyturn buy 1 --max 0.5{"\n"}
            2/5 CHECKED  copy matches the fingerprint{"\n"}
            3/5 PAID     0.2 {symbol} into the contract{"\n"}
            4/5 KEY      seller released the key{"\n"}
            <span className="g">5/5 OPENED   all 4 pieces match</span>
          </pre>
        </div>
      </section>

      <section className="section" id="limits">
        <div className="wrap">
          <div className="section-head">
            <p className="eyebrow">What it proves</p>
            <h2 className="h2">Exact delivery is proven. Quality is yours to judge.</h2>
          </div>
          <ul className="limits">
            <li>
              <strong>Proven by the contract</strong>
              <span className="muted">You received, byte for byte, the file whose fingerprint was listed. If not, you are refunded and take the seller&rsquo;s deposit.</span>
            </li>
            <li>
              <strong>Not proven</strong>
              <span className="muted">That the file is good. Free sample pieces and buyer ratings are there for that. A buyer can still re-share a file, as with any download.</span>
            </li>
            <li>
              <strong>The maths</strong>
              <span className="muted">Delivery rests on hash functions alone: commitments and Merkle proofs. Wallet and offer signatures are standard ECDSA today.</span>
            </li>
            <li>
              <strong>Status</strong>
              <span className="muted">Live on QDay Aevum testnet with test tokens. The contracts are verified on the explorer and unaudited.</span>
            </li>
          </ul>
        </div>
      </section>

      <section className="section">
        <div className="wrap close">
          <h2 className="display" style={{ maxWidth: "16ch" }}>
            You pay, and the key turns.
          </h2>
          <div className="row" style={{ justifyContent: "center" }}>
            <Link className="btn" href="/browse">
              Buy a file
            </Link>
            <Link className="btn ghost" href="/sell">
              List a file
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
