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

interface WalletContext {
  /** Read-only client, always available. */
  read: KeyturnClient;
  /** Client that can send transactions; undefined until a wallet is connected on the right network. */
  client?: KeyturnClient;
  address?: Address;
  kind?: Kind;
  wrongNetwork: boolean;
  hasBrowserWallet: boolean;
  balances?: Balances;
  connecting: boolean;
  error?: string;
  connectBrowser: () => Promise<void>;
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

type Eth = { request: (a: { method: string; params?: unknown[] }) => Promise<any>; on?: (e: string, f: (...a: any[]) => void) => void; removeListener?: (e: string, f: (...a: any[]) => void) => void };
const eth = (): Eth | undefined => (typeof window === "undefined" ? undefined : (window as any).ethereum);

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

export function WalletProvider({ children }: { children: ReactNode }) {
  const [address, setAddress] = useState<Address>();
  const [kind, setKind] = useState<Kind>();
  const [client, setClient] = useState<KeyturnClient>();
  const [wrongNetwork, setWrongNetwork] = useState(false);
  const [hasBrowserWallet, setHasBrowserWallet] = useState(false);
  const [balances, setBalances] = useState<Balances>();
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string>();
  const tick = useRef(0);
  const [nonce, setNonce] = useState(0);

  const useBrowserAccount = useCallback((e: Eth, account: Address, chainHex: string) => {
    const ok = chainHex === CHAIN_HEX;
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
    localStorage.removeItem(K_KIND);
  }, []);

  const connectBrowser = useCallback(async () => {
    const e = eth();
    setError(undefined);
    if (!e) return setError("No wallet found in this browser. Install MetaMask, or use the demo wallet.");
    setConnecting(true);
    try {
      const accounts: Address[] = await e.request({ method: "eth_requestAccounts" });
      await ensureNetwork(e).catch(() => {});
      useBrowserAccount(e, accounts[0], await e.request({ method: "eth_chainId" }));
    } catch (err: any) {
      setError(err?.code === 4001 ? "You closed the wallet request. Nothing was connected." : "The wallet did not connect. Open it and try again.");
    } finally {
      setConnecting(false);
    }
  }, [useBrowserAccount]);

  const connectDemo = useCallback(() => {
    setError(undefined);
    let key = localStorage.getItem(K_DEMO) as Hex | null;
    if (!key) {
      key = generatePrivateKey();
      localStorage.setItem(K_DEMO, key);
    }
    const account = privateKeyToAccount(key);
    setAddress(account.address);
    setKind("demo");
    setWrongNetwork(false);
    setClient(new KeyturnClient({ account }));
    localStorage.setItem(K_KIND, "demo");
  }, []);

  const switchNetwork = useCallback(async () => {
    const e = eth();
    if (!e || !address) return;
    try {
      await ensureNetwork(e);
      useBrowserAccount(e, address, await e.request({ method: "eth_chainId" }));
    } catch {
      setError(`Your wallet did not switch. Choose "${config.chain.name}" in the wallet's network list.`);
    }
  }, [address, useBrowserAccount]);

  // Restore the last session and follow wallet events.
  useEffect(() => {
    const e = eth();
    setHasBrowserWallet(!!e);
    const saved = localStorage.getItem(K_KIND);
    if (saved === "demo") connectDemo();
    if (saved === "browser" && e) {
      Promise.all([e.request({ method: "eth_accounts" }), e.request({ method: "eth_chainId" })])
        .then(([accounts, chainHex]) => accounts[0] && useBrowserAccount(e, accounts[0], chainHex))
        .catch(() => {});
    }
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
  }, [connectDemo, disconnect, useBrowserAccount]);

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
      hasBrowserWallet,
      balances,
      connecting,
      error,
      connectBrowser,
      connectDemo,
      switchNetwork,
      disconnect,
      refresh: () => setNonce((n) => n + 1),
    }),
    [client, address, kind, wrongNetwork, hasBrowserWallet, balances, connecting, error, connectBrowser, connectDemo, switchNetwork, disconnect],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useWallet(): WalletContext {
  const v = useContext(Ctx);
  if (!v) throw new Error("useWallet must be used inside WalletProvider");
  return v;
}
