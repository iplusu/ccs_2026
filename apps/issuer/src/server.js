import express from "express";
import multer from "multer";
import fs from "fs";
import path from "path";
import { ethers } from "ethers";

import trustAbi from "../abi/TrustRegistry.json" assert { type: "json" };
import credStatusAbi from "../abi/CredentialStatus.json" assert { type: "json" };

const PORT = Number(process.env.PORT || 3001);
const RPC_URL = process.env.RPC_URL || "http://127.0.0.1:8545";
const ADDRESSES_PATH = process.env.ADDRESSES_PATH || "/shared/addresses.json";
const ISSUER_ID = process.env.ISSUER_ID || "did:example:university-x";
const ISSUER_PRIVKEY = process.env.ISSUER_PRIVKEY || "";
const ACC_URL = process.env.ACCUMULATOR_URL || "http://127.0.0.1:4000";

const upload = multer({ storage: multer.memoryStorage() });

function loadAddresses() {
  if (!fs.existsSync(ADDRESSES_PATH)) return null;
  return JSON.parse(fs.readFileSync(ADDRESSES_PATH, "utf8"));
}

function stableStringify(obj) {
  // minimal canonicalization: deep-sort keys
  if (obj === null || typeof obj !== "object") return JSON.stringify(obj);
  if (Array.isArray(obj)) return "[" + obj.map(stableStringify).join(",") + "]";
  const keys = Object.keys(obj).sort();
  return "{" + keys.map(k => JSON.stringify(k) + ":" + stableStringify(obj[k])).join(",") + "}";
}

function vcPayloadForHash(vc) {
  const clone = JSON.parse(JSON.stringify(vc));
  delete clone.proof;
  return clone;
}

function credHashHex(vc) {
  const payload = stableStringify(vcPayloadForHash(vc));
  return ethers.keccak256(ethers.toUtf8Bytes(payload));
}

async function signVC(wallet, vc) {
  const payload = stableStringify(vcPayloadForHash(vc));
  const sig = await wallet.signMessage(payload);
  vc.proof = {
    type: "EthSign",
    created: new Date().toISOString(),
    proofPurpose: "assertionMethod",
    verificationMethod: wallet.address,
    signature: sig
  };
  return vc;
}

async function fetchJson(url, opts) {
  const res = await fetch(url, { ...opts, headers: { "content-type": "application/json", ...(opts?.headers||{}) } });
  return await res.json();
}

const app = express();
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

let lastIssued = null;

app.get("/", (_req, res) => {
  res.setHeader("content-type", "text/html");
  res.end(`
    <html><body style="font-family: sans-serif; max-width: 900px; margin: 40px auto;">
      <h1>Issuer Portal</h1>
      <p><b>Issuer ID:</b> ${ISSUER_ID}</p>
      <p><b>Accumulator:</b> ${ACC_URL}</p>

      <h2>Issue (default)</h2>
      <form method="POST" action="/issue">
        <label>Revocation mode:</label>
        <select name="mode">
          <option value="onchain">Model A (On-chain CredentialStatus)</option>
          <option value="accumulator">Model B (Accumulator witness)</option>
        </select>
        <button type="submit">Issue</button>
      </form>

      <h2>Revoke last issued</h2>
      <form method="POST" action="/revoke">
        <button type="submit">Revoke</button>
      </form>

      <h2>Download last issued VC</h2>
      <a href="/download">Download VC JSON</a>

      <hr/>
      <h3>Notes</h3>
      <ul>
        <li>This prototype signs a canonical JSON string (sorted keys) using Ethereum <code>signMessage</code>.</li>
        <li>Verifier checks issuer trust + signature + revocation.</li>
      </ul>
    </body></html>
  `);
});

app.post("/issue", async (req, res) => {
  const mode = String(req.body.mode || "onchain");
  const addresses = loadAddresses();
  if (!addresses) return res.status(503).send("addresses.json not ready yet");
  if (!ISSUER_PRIVKEY) return res.status(500).send("ISSUER_PRIVKEY missing");

  const provider = new ethers.JsonRpcProvider(RPC_URL);
  const wallet = new ethers.Wallet(ISSUER_PRIVKEY, provider);

  const now = new Date().toISOString();
  const vc = {
    "@context": ["https://www.w3.org/2018/credentials/v1"],
    type: ["VerifiableCredential", "UniversityCredential"],
    issuer: ISSUER_ID,
    issuanceDate: now,
    credentialSubject: {
      id: "did:example:holder-1",
      name: "Student One",
      degree: "MS Computer Science"
    }
  };

  // Attach status pointer
  const credHash = credHashHex(vc);
  const credId = credHash; // in this prototype, credId = credHash
  if (mode === "accumulator") {
    const w = await fetchJson(`${ACC_URL}/witness`, { method: "POST", body: JSON.stringify({ credId }) });
    vc.credentialStatus = {
      type: "AccumulatorStatus",
      service: ACC_URL,
      credId,
      epoch: w.epoch,
      witness: w.witness
    };
  } else {
    vc.credentialStatus = {
      type: "OnChainStatus",
      contract: addresses.contracts.CredentialStatus,
      credHash
    };
  }

  await signVC(wallet, vc);
  lastIssued = vc;

  res.redirect("/");
});

app.get("/download", (_req, res) => {
  if (!lastIssued) return res.status(404).send("no VC issued yet");
  res.setHeader("content-type", "application/json");
  res.setHeader("content-disposition", "attachment; filename=vc.json");
  res.end(JSON.stringify(lastIssued, null, 2));
});

app.post("/revoke", async (_req, res) => {
  if (!lastIssued) return res.status(404).send("no VC issued yet");
  const addresses = loadAddresses();
  if (!addresses) return res.status(503).send("addresses.json not ready yet");

  const status = lastIssued.credentialStatus;
  const credHash = credHashHex(lastIssued);

  if (status?.type === "AccumulatorStatus") {
    const credId = status.credId || credHash;
    await fetchJson(`${ACC_URL}/revoke`, { method: "POST", body: JSON.stringify({ credId }) });
    // refresh witness for UI correctness
    const w = await fetchJson(`${ACC_URL}/witness`, { method: "POST", body: JSON.stringify({ credId }) });
    lastIssued.credentialStatus.epoch = w.epoch;
    lastIssued.credentialStatus.witness = w.witness;
  } else {
    const provider = new ethers.JsonRpcProvider(RPC_URL);
    const wallet = new ethers.Wallet(ISSUER_PRIVKEY, provider);
    const cs = new ethers.Contract(addresses.contracts.CredentialStatus, credStatusAbi.abi, wallet);
    await (await cs.revoke(credHash)).wait();
  }

  res.redirect("/");
});

app.listen(PORT, () => console.log(`issuer app on :${PORT}`));
