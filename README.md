# Trust VC Prototype (Consortium Trust Registry + Revocation)

This repository is a runnable prototype for:
- A **consortium-governed on-chain TrustRegistry** (issuer onboarding, status, key rotation)
- Two revocation modes:
  - **Model A (on-chain status list)** via `CredentialStatus.sol`
  - **Model B (RSA accumulator non-revocation witness)** via `services/accumulator`
- Simple **issuer** and **verifier** web apps for demos
- **Replayable traces** (scenario runner)

## Quick start (Docker)

1. Install Docker + Docker Compose.
2. From repo root:

```bash
docker compose up --build
```

Then open:
- Issuer portal: http://localhost:3001
- Verifier portal: http://localhost:3002

The stack starts:
- Clique PoA Ethereum (3 nodes; RPC on `http://localhost:8545`)
- Contract deployer (Hardhat) that writes `shared/addresses.json`
- Accumulator service (port 4000)
- Issuer app (port 3001)
- Verifier app (port 3002)

## Demo flow

1. In Issuer portal, click **Issue** (default VC). Download the JSON.
2. In Verifier portal, upload the VC JSON and click **Verify**.
3. In Issuer portal, click **Revoke** for the last issued VC, then verify again.

You can switch revocation mode per-credential using the `credentialStatus.type` field:
- `"OnChainStatus"` uses `CredentialStatus.isRevoked(credHash)`
- `"AccumulatorStatus"` uses the accumulator witness check

## Security note

This is a research prototype. It includes fixed demo keys and simplified VC JSON (not full W3C-JWS JSON-LD).
