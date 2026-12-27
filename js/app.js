/* CrossPromo shared core: wallet, contract reads/writes, formatting. */
window.CP = (function () {
  "use strict";

  const SEPOLIA_HEX = "0xaa36a7";
  const SEPOLIA_ID = 11155111n;
  const STORE_KEY = "crosspromo.addr";
  const SCAN_BLOCKS = 50000;
  const CHUNK = 2000;

  const ABI = [
    "function admin() view returns (address)",
    "function campaignCount() view returns (uint256)",
    "function isShop(address) view returns (bool)",
    "function campaigns(uint256) view returns (address source,address target,uint256 limit,uint256 used,uint256 expiry)",
    "function referrals(uint256,bytes32) view returns (uint8)",
    "function approveShop(address shop)",
    "function createCampaign(address source,uint256 limit,uint256 daysValid)",
    "function issue(uint256 id,bytes32 codeHash)",
    "function cancel(uint256 id,bytes32 codeHash)",
    "function confirm(uint256 id,string code)",
    "event ShopApproved(address shop)",
    "event CampaignCreated(uint256 id,address source,address target,uint256 limit,uint256 expiry)",
    "event Issued(uint256 id,bytes32 codeHash)",
    "event Confirmed(uint256 id,bytes32 codeHash)",
    "event Cancelled(uint256 id,bytes32 codeHash)"
  ];

  const state = {
    connected: false,
    busy: false,
    wallet: null,
    chainId: null,
    address: null,
    admin: null,
    isShop: false,
    campaigns: [],
    shops: [],
    events: [],
    referrals: new Map(),
    error: ""
  };

  let provider = null;
  let signer = null;
  let ro = null;
  let rw = null;
  const listeners = new Set();

  const emit = () => listeners.forEach((fn) => { try { fn(state); } catch (e) { console.error(e); } });
  const on = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

  /* ---------- formatting ---------- */
  const short = (a) => (a ? a.slice(0, 6) + "…" + a.slice(-4) : "");
  const sameAddress = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
  const fmt = (hex) => hex.match(/.{1,4}/g).join("-");

  function normalizeCode(input) {
    const t = String(input || "").trim().toUpperCase().replace(/[\s-]/g, "");
    return /^[0-9A-F]{32}$/.test(t) ? fmt(t) : null;
  }
  function newCode() {
    const hex = Array.from(crypto.getRandomValues(new Uint8Array(16)))
      .map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
    return fmt(hex);
  }
  function hashOf(code) { return ethers.id(code); }

  function errText(e) {
    if (!e) return "Something went wrong.";
    if (e.code === "ACTION_REJECTED" || e.code === 4001) return "Transaction rejected in your wallet.";
    if (e.code === "INSUFFICIENT_FUNDS") return "Not enough Sepolia ETH to pay for gas.";
    if (e.code === "CALL_EXCEPTION") return e.reason || "The contract rejected this. Check the account, code, limit and expiry.";
    return e.shortMessage || e.reason || e.message || String(e);
  }

  /* ---------- derived helpers ---------- */
  function roleOf(c) {
    if (!state.wallet) return "none";
    if (sameAddress(c.source, state.wallet)) return "source";
    if (sameAddress(c.target, state.wallet)) return "target";
    return "none";
  }
  function statusOf(c) {
    const now = Math.floor(Date.now() / 1000);
    if (Number(c.expiry) <= now) return "expired";
    if (Number(c.used) >= Number(c.limit)) return "full";
    return "open";
  }
  function daysLeft(c) {
    const secs = Number(c.expiry) - Math.floor(Date.now() / 1000);
    if (secs <= 0) return 0;
    return Math.ceil(secs / 86400);
  }
  function myCampaigns() {
    return state.campaigns.filter((c) => roleOf(c) !== "none");
  }
  function stats() {
    const mine = sameAddress(state.wallet, state.admin) ? state.campaigns : myCampaigns();
    const ids = new Set(mine.map((c) => String(c.id)));
    let issued = 0, confirmed = 0, cancelled = 0;
    for (const ev of state.events) {
      if (!ids.has(String(ev.id))) continue;
      if (ev.name === "Issued") issued++;
      else if (ev.name === "Confirmed") confirmed++;
      else if (ev.name === "Cancelled") cancelled++;
    }
    return {
      asSource: mine.filter((c) => roleOf(c) === "source").length,
      asTarget: mine.filter((c) => roleOf(c) === "target").length,
      issued, confirmed, cancelled,
      total: state.campaigns.length
    };
  }

  /* ---------- wallet ---------- */
  function savedAddress() {
    try { return localStorage.getItem(STORE_KEY) || ""; } catch { return ""; }
  }
  function rememberAddress(a) {
    try { a ? localStorage.setItem(STORE_KEY, a) : localStorage.removeItem(STORE_KEY); } catch {}
  }

  async function ensureSepolia() {
    try {
      await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: SEPOLIA_HEX }] });
    } catch (e) {
      if (e && e.code !== 4902) throw e;
      await window.ethereum.request({
        method: "wallet_addEthereumChain",
        params: [{
          chainId: SEPOLIA_HEX,
          chainName: "Sepolia",
          nativeCurrency: { name: "Sepolia Ether", symbol: "ETH", decimals: 18 },
          rpcUrls: ["https://rpc.sepolia.org"],
          blockExplorerUrls: ["https://sepolia.etherscan.io"]
        }]
      });
    }
  }

  async function connect(address) {
    if (!window.ethereum) throw new Error("Install MetaMask first.");
    if (!ethers.isAddress(address)) throw new Error("Paste a valid contract address.");
    await ensureSepolia();

    provider = new ethers.BrowserProvider(window.ethereum);
    signer = await provider.getSigner();
    const net = await provider.getNetwork();
    if (net.chainId !== SEPOLIA_ID) throw new Error("Switch MetaMask to Sepolia (chain 11155111).");
    if ((await provider.getCode(address)) === "0x") throw new Error("No contract at this address on Sepolia.");

    const checksum = ethers.getAddress(address);
    state.address = checksum;
    state.wallet = await signer.getAddress();
    state.chainId = Number(net.chainId);
    state.connected = true;
    state.error = "";
    rememberAddress(checksum);

    ro = new ethers.Contract(checksum, ABI, provider);
    rw = new ethers.Contract(checksum, ABI, signer);
    emit();
    await load();
    return state;
  }

  function disconnect() {
    provider = signer = ro = rw = null;
    Object.assign(state, {
      connected: false, wallet: null, chainId: null, address: null,
      admin: null, isShop: false, campaigns: [], shops: [], events: [],
      referrals: new Map(), error: "", busy: false
    });
    emit();
  }

  async function loadEvents(latest) {
    const from = Math.max(0, latest - SCAN_BLOCKS);
    const ranges = [];
    for (let hi = latest; hi > from; hi -= CHUNK) ranges.push([Math.max(from, hi - CHUNK + 1), hi]);

    const logs = [];
    for (let i = 0; i < ranges.length; i += 5) {
      const batch = await Promise.allSettled(ranges.slice(i, i + 5).map(([lo, hi]) => ro.queryFilter("*", lo, hi)));
      for (const r of batch) if (r.status === "fulfilled") logs.push(...r.value);
    }

    logs.sort((a, b) => (b.blockNumber - a.blockNumber) || (b.index - a.index));
    const events = [], shops = new Map(), referrals = new Map();
    for (const l of logs) {
      if (!l.fragment) continue;
      const a = l.args, name = l.fragment.name;
      const ev = { name, block: l.blockNumber, tx: l.transactionHash };
      if (name === "ShopApproved") {
        shops.set(a.shop.toLowerCase(), a.shop);
        ev.shop = a.shop;
      } else if (name === "CampaignCreated") {
        ev.id = Number(a.id); ev.source = a.source; ev.target = a.target;
        ev.limit = Number(a.limit); ev.expiry = Number(a.expiry);
      } else {
        ev.id = Number(a.id); ev.codeHash = a.codeHash;
        const status = name === "Issued" ? 1 : name === "Confirmed" ? 2 : 3;
        referrals.set(ev.id + ":" + String(a.codeHash).toLowerCase(), status);
      }
      events.push(ev);
    }
    state.events = events;
    state.shops = [...shops.values()];
    state.referrals = referrals;
  }

  async function load() {
    if (!ro) return;
    state.busy = true;
    state.error = "";
    emit();
    try {
      state.admin = ethers.getAddress(await ro.admin());
      state.isShop = await ro.isShop(state.wallet);

      const count = Number(await ro.campaignCount());
      const start = Math.max(1, count - 199);
      const ids = [];
      for (let i = start; i <= count; i++) ids.push(i);

      const campaigns = [];
      for (let i = 0; i < ids.length; i += 10) {
        const part = await Promise.all(ids.slice(i, i + 10).map(async (id) => {
          const c = await ro.campaigns(id);
          return { id, source: c.source, target: c.target, limit: c.limit, used: c.used, expiry: c.expiry };
        }));
        campaigns.push(...part);
      }
      state.campaigns = campaigns;

      const latest = await provider.getBlockNumber();
      await loadEvents(latest);
    } catch (e) {
      state.error = errText(e);
    } finally {
      state.busy = false;
      emit();
    }
  }

  /* ---------- writes ---------- */
  async function send(fn, args) {
    if (!rw) throw new Error("Connect your wallet first.");
    if (state.busy) throw new Error("A transaction is already in progress.");
    state.busy = true; state.error = ""; emit();
    try {
      const tx = await rw[fn](...args);
      await tx.wait();
      return tx.hash;
    } finally {
      state.busy = false; emit();
    }
  }

  const actions = {
    approveShop: (addr) => {
      if (!ethers.isAddress(addr)) return Promise.reject(new Error("Enter a valid shop wallet address."));
      return send("approveShop", [ethers.getAddress(addr)]);
    },
    createCampaign: (source, limit, days) => {
      if (!ethers.isAddress(source)) return Promise.reject(new Error("Enter a valid partner wallet address."));
      if (!Number.isInteger(limit) || limit < 1) return Promise.reject(new Error("Referral limit must be 1 or more."));
      if (!Number.isInteger(days) || days < 1) return Promise.reject(new Error("Days valid must be 1 or more."));
      return send("createCampaign", [ethers.getAddress(source), limit, days]);
    },
    issue: (id, code) => {
      const c = normalizeCode(code);
      if (!c) return Promise.reject(new Error("Code must be 32 hex characters."));
      return send("issue", [id, hashOf(c)]);
    },
    cancel: (id, code) => {
      const c = normalizeCode(code);
      if (!c) return Promise.reject(new Error("Code must be 32 hex characters."));
      return send("cancel", [id, hashOf(c)]);
    },
    confirm: (id, code) => {
      const c = normalizeCode(code);
      if (!c) return Promise.reject(new Error("Enter the full 32-character code."));
      return send("confirm", [id, c]);
    }
  };

  async function refresh() { await load(); }

  if (window.ethereum && window.ethereum.on) {
    window.ethereum.on("accountsChanged", () => { if (state.connected) connect(state.address).catch((e) => { state.error = errText(e); emit(); }); });
    window.ethereum.on("chainChanged", () => { if (state.connected) connect(state.address).catch((e) => { state.error = errText(e); emit(); }); });
  }

  return {
    SEPOLIA_ID, ABI, state, on, connect, disconnect, refresh, load, actions,
    normalizeCode, newCode, hashOf, errText, short, sameAddress, fmt,
    roleOf, statusOf, daysLeft, myCampaigns, stats, savedAddress, rememberAddress
  };
})();
