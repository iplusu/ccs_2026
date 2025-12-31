import express from "express";
import multer from "multer";
import fs from "fs";
import { ethers } from "ethers";

import trustAbi from "../abi/TrustRegistry.json" assert { type: "json" };
import credStatusAbi from "../abi/CredentialStatus.json" assert { type: "json" };

const PORT = Number(process.env.PORT || 3002);
const RPC_URL = process.env.RPC_URL || "http://127.0.0.1:8545";
const ADDRESSES_PATH = process.env.ADDRESSES_PATH || "/shared/addresses.json";
const ACC_URL = process.env.ACCUMULATOR_URL || "http://127.0.0.1:4000";

const upload = multer({ storage: multer.memoryStorage() });

function loadAddresses() {
  if (!fs.existsSync(ADDRESSES_PATH)) return null;
  return JSON.parse(fs.readFileSync(ADDRESSES_PATH, "utf8"));
}

function stableStringify(obj) {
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

async function fetchJson(url, opts) {
  const res = await fetch(url, { ...opts, headers: { "content-type": "application/json", ...(opts?.headers||{}) } });
  return await res.json();
}

async function verifyVC(vc, policy="strict") {
  const addresses = loadAddresses();
  if (!addresses) return { ok:false, reason:"addresses.json not ready" };

  const provider = new ethers.JsonRpcProvider(RPC_URL);
  const trust = new ethers.Contract(addresses.contracts.TrustRegistry, trustAbi.abi, provider);

  const issuerId = String(vc.issuer || "");
  if (!issuerId) return { ok:false, reason:"missing issuer" };

  const issuerIdHash = ethers.keccak256(ethers.toUtf8Bytes(issuerId));
  const [exists, status, _issuerId, _meta, keyCount] = await trust.getIssuer(issuerIdHash);

  if (!exists) return { ok:false, reason:"Issuer not in TrustRegistry" };

  // Status: 1 Active, 2 Suspended, 3 Revoked
  if (status === 3n) return { ok:false, reason:"Issuer revoked" };
  if (status === 2n && policy === "strict") return { ok:false, reason:"Issuer suspended (strict policy)" };

  // Signature check
  if (!vc.proof?.signature || !vc.proof?.verificationMethod) return { ok:false, reason:"Missing proof" };
  const signedPayload = stableStringify(vcPayloadForHash(vc));
  const recovered = ethers.verifyMessage(signedPayload, vc.proof.signature);

  // Check key is listed + active
  let keyOk = false;
  for (let i = 0n; i < keyCount; i++) {
    const k = await trust.getKeyAt(issuerIdHash, i);
    const keyAddr = k[0];
    const revoked = k[3];
    if (revoked) continue;
    if (keyAddr.toLowerCase() === recovered.toLowerCase()) {
      keyOk = true;
      break;
    }
  }
  if (!keyOk) return { ok:false, reason:"Signature key not trusted/active for issuer" };

  // Revocation
  const credHash = credHashHex(vc);
  const st = vc.credentialStatus;

  if (st?.type === "OnChainStatus") {
    const cs = new ethers.Contract(addresses.contracts.CredentialStatus, credStatusAbi.abi, provider);
    const revoked = await cs.isRevoked(credHash);
    if (revoked) return { ok:false, reason:"Credential revoked (on-chain)" };
  } else if (st?.type === "AccumulatorStatus") {
    const credId = st.credId || credHash;
    const witness = st.witness;
    if (!witness?.d || witness?.t === undefined) return { ok:false, reason:"Missing accumulator witness" };
    // Ask accumulator service to verify witness against its current state
    const vr = await fetchJson(`${ACC_URL}/verify-witness`, { method:"POST", body: JSON.stringify({ credId, witness }) });
    if (!vr.ok) return { ok:false, reason:"Accumulator witness invalid (update witness or revoked)" };
  } else {
    return { ok:false, reason:"Unknown credentialStatus type" };
  }

  if (status === 2n && policy === "lenient") {
    return { ok:true, warning:"Issuer suspended (lenient policy)" };
  }

  return { ok:true };
}

const app = express();
app.use(express.json());

app.get("/", (_req, res) => {
  res.setHeader("content-type", "text/html");
  res.end(`
    <html><body style="font-family: sans-serif; max-width: 900px; margin: 40px auto;">
      <h1>Verifier Portal</h1>
      <form method="POST" action="/verify" enctype="multipart/form-data">
        <label>Policy:</label>
        <select name="policy">
          <option value="strict">Strict (reject suspended)</option>
          <option value="lenient">Lenient (warn on suspended)</option>
        </select>
        <div style="margin-top: 10px;">
          <input type="file" name="vcfile" accept="application/json" required />
        </div>
        <div style="margin-top: 10px;">
          <button type="submit">Verify</button>
        </div>
      </form>
      <hr/>
      <h2>Result</h2>
      <pre id="out">${""}</pre>
    </body></html>
  `);
});

app.post("/verify", upload.single("vcfile"), async (req, res) => {
  try {
    const policy = String(req.body.policy || "strict");
    const vc = JSON.parse(req.file.buffer.toString("utf8"));
    const result = await verifyVC(vc, policy);
    res.setHeader("content-type", "text/html");
    res.end(`
      <html><body style="font-family: sans-serif; max-width: 900px; margin: 40px auto;">
        <h1>Verifier Result</h1>
        <p><a href="/">Back</a></p>
        <pre>${JSON.stringify(result, null, 2)}</pre>
      </body></html>
    `);
  } catch (e) {
    res.status(400).send(String(e));
  }
});

app.listen(PORT, () => console.log(`verifier app on :${PORT}`));
