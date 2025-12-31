## Artifact Manifest

We release a complete artifact bundle supporting the prototype and evaluation of our consortium-governed trust registry and revocation model. The bundle includes (i) a reproducible execution environment description (Docker/Compose versions, OS/kernel details), (ii) deployment ground truth (`addresses.json`) recording chain ID and the on-chain contract addresses, (iii) full system runtime logs (`compose_logs.txt`) for replayability, (iv) an accumulator state snapshot (`accumulator_state.json`) for the accumulator-based revocation mode, (v) an on-chain governance trace (`governance_txs.jsonl`) containing TrustRegistry proposal lifecycle events (created/approved/executed) with full transaction hashes and block numbers, and (vi) scenario inputs and outputs for five replayable evaluation scenarios (S1–S5), including the exact VC JSON files (`S*_vc.json`) and verifier result screenshots (`S*_result*.png`). These artifacts allow independent reproduction of issuer onboarding, key publication/rotation, credential revocation, issuer suspension, and verifier policy outcomes (strict vs lenient) without relying on external services.

## Claim → Evidence mapping table

| Claim / Evaluation point | Evidence file(s) in `artifacts.zip` | What the evidence shows |
|---|---|---|
| Prototype deployed with known addresses and chain configuration | `addresses.json` | Chain ID, TrustRegistry address, CredentialStatus address, AccumulatorAnchor address, issuer identifier/hash, consortium member addresses. |
| Reproducible environment description | `docker_version.txt`, `compose_version.txt`, `os.txt`, `kernel.txt` | Exact runtime environment used to execute the prototype. |
| End-to-end system execution (containers started and interacted with) | `compose_logs.txt` | Container-level evidence of services running (chain, deployer, accumulator, issuer, verifier) and runtime activity. |
| Consortium governance enforces proposal → approval → execution | `governance_txs.jsonl` | TrustRegistry event trace containing `ProposalCreated`, `ProposalApproved`, `ProposalExecuted` with full tx hashes and block numbers. |
| Issuer onboarding executed via governance | `governance_txs.jsonl` | Proposal lifecycle corresponding to `_upsertIssuer(...)` (Proposal 1). |
| Initial issuer signing key published on-chain via governance | `governance_txs.jsonl` | Proposal lifecycle corresponding to `_addKey(...)` (Proposal 2). |
| Key rotation supported without deleting historical keys (old VC remains verifiable) | `governance_txs.jsonl`, `S3_old_vc.json`, `S3_old_vc_result.png`, `S3_key_rotation.txt` | Governance adds an additional key (Proposal 3) while the old VC (issued pre-rotation) still verifies successfully. |
| Scenario S1: normal operation (trusted issuer, valid signature, not revoked) | `S1_vc.json`, `S1_vc_result.png` | Baseline pass case. |
| Scenario S2: issuer not in registry is rejected | `S2_vc.json`, `S2_vc_result.png` | Verification failure due to unknown or untrusted issuer. |
| Scenario S4: credential revocation causes verification failure | `S4_before.json`, `S4_after.json`, `S4_vc_result.png` | The same credential transitions from valid to revoked and is rejected by the verifier. |
| Issuer suspension affects verification according to verifier policy (strict vs lenient) | `governance_txs.jsonl`, `S5_vc.json`, `S5_vc_result_1.png`, `S5_vc_result_2.png` | Governance sets issuer status to Suspended (Proposal 4). Strict policy rejects, while lenient policy passes with warning (as shown in screenshots). |
| Accumulator-based revocation service state is recorded | `accumulator_state.json` | Snapshot of accumulator parameters/state (epoch, accumulator value, revoked count), supporting the accumulator mode claim. |
