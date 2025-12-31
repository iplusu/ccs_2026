import express from "express";
import forge from "node-forge";
import { ethers } from "ethers";
import fs from "fs";

import anchorAbi from "../abi/AccumulatorAnchor.json" assert { type: "json" };

const PORT = Number(process.env.PORT || 4000);
const RPC_URL = process.env.RPC_URL || "http://127.0.0.1:8545";
const ADDRESSES_PATH = process.env.ADDRESSES_PATH || "/shared/addresses.json";
const PRIVKEY = process.env.ACCUMULATOR_PRIVKEY || "";

// ---------- BigInt utilities ----------
function modPow(base, exp, mod) {
  base = ((base % mod) + mod) % mod;
  if (exp < 0n) throw new Error("negative exponent not allowed in modPow");
  let result = 1n;
  while (exp > 0n) {
    if (exp & 1n) result = (result * base) % mod;
    base = (base * base) % mod;
    exp >>= 1n;
  }
  return result;
}

function egcd(a, b) {
  // returns [g, x, y] with x*a + y*b = g
  let x0 = 1n, y0 = 0n;
  let x1 = 0n, y1 = 1n;
  while (b !== 0n) {
    const q = a / b;
    [a, b] = [b, a - q * b];
    [x0, x1] = [x1, x0 - q * x1];
    [y0, y1] = [y1, y0 - q * y1];
  }
  return [a, x0, y0];
}

function modInv(a, mod) {
  const [g, x] = egcd(((a % mod) + mod) % mod, mod);
  if (g !== 1n) throw new Error("no inverse");
  return ((x % mod) + mod) % mod;
}

function modPowSigned(base, exp, mod) {
  if (exp >= 0n) return modPow(base, exp, mod);
  // base^(-e) mod mod = inv(base^e)
  const pos = modPow(base, -exp, mod);
  return modInv(pos, mod);
}

// ---------- Deterministic prime mapping for credId ----------
function sha256Hex(s) {
  const md = forge.md.sha256.create();
  md.update(s, "utf8");
  return md.digest().toHex();
}

function isProbablePrime(n) {
  if (n < 2n) return false;
  const small = [2n,3n,5n,7n,11n,13n,17n,19n,23n,29n,31n,37n];
  for (const p of small) {
    if (n === p) return true;
    if (n % p === 0n) return false;
  }
  // Miller-Rabin
  let d = n - 1n;
  let s = 0n;
  while ((d & 1n) === 0n) { d >>= 1n; s++; }

  const bases = [2n, 325n, 9375n, 28178n, 450775n, 9780504n, 1795265022n]; // deterministic for 64-bit; still ok here
  for (const a0 of bases) {
    const a = a0 % (n - 2n) + 2n;
    let x = modPow(a, d, n);
    if (x === 1n || x === n - 1n) continue;
    let cont = false;
    for (let r = 1n; r < s; r++) {
      x = (x * x) % n;
      if (x === n - 1n) { cont = true; break; }
    }
    if (cont) continue;
    return false;
  }
  return true;
}

function nextPrime(n) {
  if (n <= 2n) return 2n;
  if ((n & 1n) === 0n) n += 1n;
  while (!isProbablePrime(n)) n += 2n;
  return n;
}

function primeForCredId(credId) {
  const h = sha256Hex(credId);
  const x = BigInt("0x" + h.slice(0, 16)); // 64-bit seed
  const candidate = 1000003n + (x % 1000000000n); // keep moderate size for demo
  return nextPrime(candidate);
}

// ---------- RSA modulus + accumulator state ----------
function bigIntFromHex(hex) {
  return BigInt("0x" + hex.replace(/^0x/,""));
}

function generateRsaModulusBits(bits=2048) {
  // Generate RSA keypair with forge, extract n.
  const keypair = forge.pki.rsa.generateKeyPair({bits, e: 0x10001});
  const nHex = keypair.publicKey.n.toString(16);
  return bigIntFromHex(nHex);
}

const N = generateRsaModulusBits(2048);
const g = 3n;

let revoked = [];     // array of primes
let epoch = 0n;
let u = 1n;           // product of revoked primes

function accumulatorValue() {
  return modPow(g, u, N);
}

function stateHash(acc, epoch) {
  // keccak256(abi.encode(epoch:uint64, acc:uint256))
  const enc = ethers.AbiCoder.defaultAbiCoder().encode(
    ["uint64","uint256"],
    [Number(epoch), acc.toString()]
  );
  return ethers.keccak256(enc);
}

// ---------- Optional on-chain anchoring ----------
let anchorContract = null;
let anchorWallet = null;

function tryLoadAddresses() {
  if (!fs.existsSync(ADDRESSES_PATH)) return null;
  try { return JSON.parse(fs.readFileSync(ADDRESSES_PATH, "utf8")); }
  catch { return null; }
}

async function initAnchor() {
  const addresses = tryLoadAddresses();
  if (!addresses) return;

  if (!PRIVKEY) return;

  const provider = new ethers.JsonRpcProvider(RPC_URL);
  anchorWallet = new ethers.Wallet(PRIVKEY, provider);
  anchorContract = new ethers.Contract(addresses.contracts.AccumulatorAnchor, anchorAbi.abi, anchorWallet);
}

async function maybeAnchor() {
  if (!anchorContract) return;
  const acc = accumulatorValue();
  const h = stateHash(acc, epoch);
  await (await anchorContract.updateState(h, Number(epoch))).wait();
}

// ---------- Express API ----------
const app = express();
app.use(express.json());

app.get("/state", async (_req, res) => {
  const acc = accumulatorValue();
  res.json({
    epoch: epoch.toString(),
    accumulator: acc.toString(),
    modulus: N.toString(),
    generator: g.toString(),
    revokedCount: revoked.length
  });
});

app.post("/witness", async (req, res) => {
  const credId = String(req.body?.credId || "");
  if (!credId) return res.status(400).json({error:"credId required"});

  const x = primeForCredId(credId);
  const acc = accumulatorValue();

  // If revoked, no non-revocation witness
  if (revoked.includes(x)) {
    return res.json({ revoked: true, credId, x: x.toString(), epoch: epoch.toString(), accumulator: acc.toString() });
  }

  // Bezout: s*x + t*u = 1
  const [gcd, s, t] = egcd(x, u);
  if (gcd !== 1n) return res.status(500).json({error:"gcd(x,u)!=1; cannot build witness"});

  // d = g^s mod N (supports negative s)
  const d = modPowSigned(g, s, N);

  res.json({
    revoked: false,
    credId,
    x: x.toString(),
    epoch: epoch.toString(),
    accumulator: acc.toString(),
    modulus: N.toString(),
    generator: g.toString(),
    witness: { d: d.toString(), t: t.toString() }
  });
});

app.post("/revoke", async (req, res) => {
  const credId = String(req.body?.credId || "");
  if (!credId) return res.status(400).json({error:"credId required"});

  const x = primeForCredId(credId);
  if (!revoked.includes(x)) {
    revoked.push(x);
    u = u * x;
    epoch = epoch + 1n;
    await maybeAnchor();
  }
  const acc = accumulatorValue();
  res.json({
    credId,
    x: x.toString(),
    epoch: epoch.toString(),
    accumulator: acc.toString(),
    revokedCount: revoked.length
  });
});

app.post("/verify-witness", async (req, res) => {
  // verifier helper: checks d^x * A^t == g (mod N)
  const { credId, witness } = req.body || {};
  if (!credId || !witness?.d || witness?.t === undefined) return res.status(400).json({error:"credId and witness required"});
  const x = primeForCredId(String(credId));
  const d = BigInt(String(witness.d));
  const t = BigInt(String(witness.t));
  const A = accumulatorValue();

  const left = (modPow(d, x, N) * modPowSigned(A, t, N)) % N;
  const ok = left === (g % N);
  res.json({ ok, epoch: epoch.toString() });
});

await initAnchor();
app.listen(PORT, () => console.log(`accumulator service on :${PORT}`));
