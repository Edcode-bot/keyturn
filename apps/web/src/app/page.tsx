import { chain, stablecoin } from "@keyturn/config";

const steps = [
  { tag: "01 LOCK", text: "The seller locks the file and publishes its fingerprint, plus a deposit." },
  { tag: "02 INSPECT", text: "The buyer gets the locked file free and checks random sample pieces." },
  { tag: "03 PAY", text: `The buyer pays in ${stablecoin.symbol} to the contract. The seller releases the key.` },
  { tag: "04 PROVE", text: "If the file doesn't match, one bad piece proves it. Refund plus the seller's deposit." },
];

export default function Home() {
  return (
    <main className="wrap">
      <nav className="nav">
        <img src="/icon.svg" alt="" width={32} height={32} />
        <strong>Keyturn</strong>
      </nav>
      <section className="hero">
        <h1>
          You pay, and <span className="accent">the key turns.</span>
        </h1>
        <p>
          A stablecoin checkout for digital goods, for people and AI agents. The payment only completes when
          delivery is proven, checked by the contract itself, with no judge. Live on {chain.name}.
        </p>
      </section>
      <section className="steps">
        {steps.map((s) => (
          <div className="step" key={s.tag}>
            <b>{s.tag}</b>
            <p>{s.text}</p>
          </div>
        ))}
      </section>
    </main>
  );
}
