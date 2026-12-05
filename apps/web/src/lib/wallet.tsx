"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createWalletClient, custom, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { KeyturnClient, config } from "@keyturn/sdk";

type Kind = "browser" | "demo";

interface Balances {
  native: bigint;
  token: bigint;
}

/** A wallet extension found in this browser (EIP-6963), e.g. MetaMask. */
export interface InstalledWallet {
  id: string; // rdns, e.g. io.metamask
  name: string;
  icon?: string;
}

interface WalletContext {
  /** Read-only client, always available. */
  read: KeyturnClient;
  /** Client that can send transactions; undefined until a wallet is connected on the right network. */
  client?: KeyturnClient;
  address?: Address;
  kind?: Kind;
  wrongNetwork: boolean;
  hasBrowserWallet: boolean;
  /** Every wallet extension that announced itself; empty if only a legacy window.ethereum exists. */
  wallets: InstalledWallet[];
  balances?: Balances;
  connecting: boolean;
  /** Shown while a wallet request takes long: the wallet window may be hidden. */
  hint?: string;
  error?: string;
  connectBrowser: (walletId?: string) => Promise<void>;
  connectDemo: () => void;
  switchNetwork: () => Promise<void>;
  disconnect: () => void;
  refresh: () => void;
}

const read = new KeyturnClient();
const Ctx = createContext<WalletContext | null>(null);
const CHAIN_HEX = `0x${config.chain.id.toString(16)}`;
const K_KIND = "keyturn:wallet";
const K_DEMO = "keyturn:demo-key";
const K_WALLET = "keyturn:wallet-id";

type Eth = { request: (a: { method: string; params?: unknown[] }) => Promise<any>; on?: (e: string, f: (...a: any[]) => void) => void; removeListener?: (e: string, f: (...a: any[]) => void) => void };

// ── EIP-6963: each wallet extension announces itself, so several can coexist without fighting
//    over window.ethereum (a common reason "MetaMask doesn't open").
const announced = new Map<string, { info: InstalledWallet; provider: Eth }>();
const legacy = (): Eth | undefined => (typeof window === "undefined" ? undefined : (window as any).ethereum);

function providerFor(id?: string | null): Eth | undefined {
  if (id && announced.has(id)) return announced.get(id)!.provider;
  if (!id) {
    const mm = announced.get("io.metamask");
    if (mm) return mm.provider;
  }
  return legacy() ?? [...announced.values()][0]?.provider;
}

async function ensureNetwork(e: Eth) {
  if ((await e.request({ method: "eth_chainId" })) === CHAIN_HEX) return;
  try {
    await e.request({ method: "wallet_switchEthereumChain", params: [{ chainId: CHAIN_HEX }] });
  } catch (err: any) {
    if (err?.code !== 4902 && !/Unrecognized chain|not been added/i.test(String(err?.message))) throw err;
    await e.request({
      method: "wallet_addEthereumChain",
      params: [
        {
          chainId: CHAIN_HEX,
          chainName: config.chain.name,
          nativeCurrency: config.chain.nativeCurrency,
          rpcUrls: config.chain.rpcUrls.default.http,
          blockExplorerUrls: [config.links.explorer],
        },
      ],
    });
  }
}

function connectError(err: any): string {
  if (err?.code === 4001) return "You closed the wallet request. Nothing was connected.";
  if (err?.code === -32002)
    return "Your wallet already has a connection request waiting. Click the wallet's icon in the browser toolbar (top right) and approve it there.";
  return "The wallet did not connect. Click its icon in the browser toolbar to unlock it, then try again.";
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const [address, setAddress] = useState<Address>();
  const [kind, setKind] = useState<Kind>();
  const [client, setClient] = useState<KeyturnClient>();
  const [wrongNetwork, setWrongNetwork] = useState(false);
  const [wallets, setWallets] = useState<InstalledWallet[]>([]);
  const [hasLegacy, setHasLegacy] = useState(false);
  const [balances, setBalances] = useState<Balances>();
  const [connecting, setConnecting] = useState(false);
  const [hint, setHint] = useState<string>();
  const [error, setError] = useState<string>();
  const [active, setActive] = useState<Eth>();
  const tick = useRef(0);
  const [nonce, setNonce] = useState(0);

  const useBrowserAccount = useCallback((e: Eth, account: Address, chainHex: string) => {
    const ok = chainHex === CHAIN_HEX;
    setActive(e);
    setAddress(account);
    setKind("browser");
    setWrongNetwork(!ok);
    setClient(ok ? new KeyturnClient({ walletClient: createWalletClient({ account, chain: config.chain, transport: custom(e) }) }) : undefined);
    localStorage.setItem(K_KIND, "browser");
  }, []);

  const disconnect = useCallback(() => {
    setAddress(undefined);
    setKind(undefined);
    setClient(undefined);
    setBalances(undefined);
    setWrongNetwork(false);
    setActive(undefined);
    localStorage.removeItem(K_KIND);
  }, []);

  const connectBrowser = useCallback(
    async (walletId?: string) => {
      const e = providerFor(walletId);
      setError(undefined);
      if (!e) return setError("No wallet found in this browser. Install MetaMask, or use the demo wallet.");
      setConnecting(true);
      // If nothing seems to happen, the wallet window is often hidden behind the browser.
      const slow = setTimeout(
        () => setHint("Waiting for your wallet… If no window opened, click the wallet's icon in the browser toolbar (top right)."),
        6000,
      );
      try {
        const accounts: Address[] = await e.request({ method: "eth_requestAccounts" });
        await ensureNetwork(e).catch(() => {});
        if (walletId) localStorage.setItem(K_WALLET, walletId);
        else localStorage.removeItem(K_WALLET);
        useBrowserAccount(e, accounts[0], await e.request({ method: "eth_chainId" }));
      } catch (err: any) {
        setError(connectError(err));
      } finally {
        clearTimeout(slow);
        setHint(undefined);
        setConnecting(false);
      }
    },
    [useBrowserAccount],
  );

  const connectDemo = useCallback(() => {
    setError(undefined);
    let key = localStorage.getItem(K_DEMO) as Hex | null;
    if (!key) {
      key = generatePrivateKey();
      localStorage.setItem(K_DEMO, key);
    }
    const account = privateKeyToAccount(key);
    setActive(undefined);
    setAddress(account.address);
    setKind("demo");
    setWrongNetwork(false);
    setClient(new KeyturnClient({ account }));
    localStorage.setItem(K_KIND, "demo");
  }, []);

  const switchNetwork = useCallback(async () => {
    const e = active ?? providerFor(localStorage.getItem(K_WALLET));
    if (!e || !address) return;
    try {
      await ensureNetwork(e);
      useBrowserAccount(e, address, await e.request({ method: "eth_chainId" }));
    } catch {
      setError(`Your wallet did not switch. Choose "${config.chain.name}" in the wallet's network list.`);
    }
  }, [active, address, useBrowserAccount]);

  // Discover installed wallets, then restore the last session.
  useEffect(() => {
    const onAnnounce = (ev: Event) => {
      const d = (ev as CustomEvent).detail;
      if (!d?.info?.rdns || !d?.provider) return;
      announced.set(d.info.rdns, { info: { id: d.info.rdns, name: d.info.name, icon: d.info.icon }, provider: d.provider });
      setWallets([...announced.values()].map((w) => w.info));
    };
    window.addEventListener("eip6963:announceProvider", onAnnounce);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    setHasLegacy(!!legacy());

    const saved = localStorage.getItem(K_KIND);
    if (saved === "demo") connectDemo();
    // Give extensions a moment to announce before reconnecting silently.
    const t = setTimeout(() => {
      if (localStorage.getItem(K_KIND) !== "browser") return;
      const e = providerFor(localStorage.getItem(K_WALLET));
      if (!e) return;
      Promise.all([e.request({ method: "eth_accounts" }), e.request({ method: "eth_chainId" })])
        .then(([accounts, chainHex]) => accounts[0] && useBrowserAccount(e, accounts[0], chainHex))
        .catch(() => {});
    }, 400);
    return () => {
      clearTimeout(t);
      window.removeEventListener("eip6963:announceProvider", onAnnounce);
    };
  }, [connectDemo, useBrowserAccount]);

  // Follow account and network changes of the connected wallet.
  useEffect(() => {
    const e = active;
    if (!e?.on) return;
    const onAccounts = (accounts: Address[]) => {
      if (localStorage.getItem(K_KIND) !== "browser") return;
      if (!accounts[0]) return disconnect();
      e.request({ method: "eth_chainId" }).then((c) => useBrowserAccount(e, accounts[0], c));
    };
    const onChain = (chainHex: string) => {
      if (localStorage.getItem(K_KIND) !== "browser") return;
      e.request({ method: "eth_accounts" }).then((a: Address[]) => a[0] && useBrowserAccount(e, a[0], chainHex));
    };
    e.on("accountsChanged", onAccounts);
    e.on("chainChanged", onChain);
    return () => {
      e.removeListener?.("accountsChanged", onAccounts);
      e.removeListener?.("chainChanged", onChain);
    };
  }, [active, disconnect, useBrowserAccount]);

  // Balances: on connect, every 12 s, and on demand.
  useEffect(() => {
    if (!address) return;
    const id = ++tick.current;
    const load = () =>
      Promise.all([read.publicClient.getBalance({ address }), read.tokenBalance(address)])
        .then(([native, token]) => id === tick.current && setBalances({ native, token }))
        .catch(() => {});
    load();
    const t = setInterval(load, 12_000);
    return () => clearInterval(t);
  }, [address, nonce]);

  const value = useMemo<WalletContext>(
    () => ({
      read,
      client,
      address,
      kind,
      wrongNetwork,
      hasBrowserWallet: hasLegacy || wallets.length > 0,
      wallets,
      balances,
      connecting,
      hint,
      error,
      connectBrowser,
      connectDemo,
      switchNetwork,
      disconnect,
      refresh: () => setNonce((n) => n + 1),
    }),
    [client, address, kind, wrongNetwork, hasLegacy, wallets, balances, connecting, hint, error, connectBrowser, connectDemo, switchNetwork, disconnect],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useWallet(): WalletContext {
  const v = useContext(Ctx);
  if (!v) throw new Error("useWallet must be used inside WalletProvider");
  return v;
}
