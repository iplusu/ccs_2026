import fs from "fs";
import path from "path";
import solc from "solc";
import { ethers } from "ethers";

// PoA node keys (paste from chain/keys/node*.pk, add 0x prefix)
const MEMBER2_PRIVKEY  = "0x59c6995e998f97a5a0044966f094538e7c0b6f6a4e7c2b8b0b84d1a7c4c4b8e1";
const MEMBER3_PRIVKEY  = "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a";


const RPC_URL = process.env.RPC_URL || "http://127.0.0.1:8545";
const sharedDir = path.resolve("./shared");
const outPath = path.join(sharedDir, "addresses.json");

// Deployer uses the first hardhat default private key (prefunded in genesis)
const DEPLOYER_PRIVKEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
// Accumulator service key (also prefunded)
const ACC_PRIVKEY = "0x59c6995e998f97a5a0044966f094538e7c0b6f6a4e7c2b8b0b84d1a7c4c4b8e1";

const issuerId = "did:example:university-x";
const issuerIdHash = ethers.keccak256(ethers.toUtf8Bytes(issuerId));

function compileAll() {
  const sources = {};
  for (const file of ["TrustRegistry.sol", "CredentialStatus.sol", "AccumulatorAnchor.sol"]) { 
    const p = path.resolve("./contracts", file);
    sources[file] = { content: fs.readFileSync(p, "utf8") };
  }

  const input = {
    language: "Solidity",
    sources,
    settings: {
      evmVersion: "paris",
      outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } }
    }
  };

  const output = JSON.parse(solc.compile(JSON.stringify(input)));
  if (output.errors) {
    const fatal = output.errors.filter(e => e.severity === "error");
    for (const e of output.errors) console.log(e.formattedMessage);
    if (fatal.length) throw new Error("solc compilation failed");
  }
  return output.contracts;
}

async function main() {
  fs.mkdirSync(sharedDir, { recursive: true });

  const provider = new ethers.JsonRpcProvider(RPC_URL);
/*  const deployer = new ethers.Wallet(DEPLOYER_PRIVKEY, provider);

  // Consortium members: 3 prefunded EOAs (same as clique signers)
  const members = [
    "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
    "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
    "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC"
  ];
  const threshold = 2;
*/
  const deployer = new ethers.Wallet(DEPLOYER_PRIVKEY, provider);
  const member2  = new ethers.Wallet(MEMBER2_PRIVKEY, provider);
  const member3  = new ethers.Wallet(MEMBER3_PRIVKEY, provider);

  const bal2 = await provider.getBalance(member2.address);
  if (bal2 < ethers.parseEther("0.1")) {
    await (await deployer.sendTransaction({ to: member2.address, value: ethers.parseEther("1.0") })).wait();
  }


// Consortium members must match the keys that will sign governance txs
  const members = [deployer.address, member2.address, member3.address];
  const threshold = 2;


  const contracts = compileAll();

  const TrustRegistry = contracts["TrustRegistry.sol"]["TrustRegistry"];
  const CredentialStatus = contracts["CredentialStatus.sol"]["CredentialStatus"];
  const AccumulatorAnchor = contracts["AccumulatorAnchor.sol"]["AccumulatorAnchor"];

  const trustFactory = new ethers.ContractFactory(TrustRegistry.abi, TrustRegistry.evm.bytecode.object, deployer);
  const trust = await trustFactory.deploy(members, threshold);
  await trust.waitForDeployment();

  // Register issuer + initial signing key via governance (proposal -> approve -> execute)
  // We'll set issuer status Active (1).
  const issuerKey = members[0]; // issuer signs with this in apps by default

  const callUpsert = trust.interface.encodeFunctionData("_upsertIssuer", [
    issuerIdHash, issuerId, "https://example.edu/accreditation", 1
  ]);

  let tx = await trust.propose(callUpsert);
  let rc = await tx.wait();
  const propId = Number(rc.logs[1].args[0]); // ProposalCreated then ProposalApproved; safe enough for prototype

  // Approve from 2nd member
//  const member2 = new ethers.Wallet("0x59c6995e998f97a5a0044966f094538e7c0b6f6a4e7c2b8b0b84d1a7c4c4b8e1", provider);
  await (await trust.connect(member2).approve(propId)).wait();
  await (await trust.execute(propId)).wait();

  const callAddKey = trust.interface.encodeFunctionData("_addKey", [
    issuerIdHash, issuerKey, 0, 0
  ]);
  tx = await trust.propose(callAddKey);
  rc = await tx.wait();
  const propId2 = Number(rc.logs[1].args[0]);
  await (await trust.connect(member2).approve(propId2)).wait();
  await (await trust.execute(propId2)).wait();

  const statusFactory = new ethers.ContractFactory(CredentialStatus.abi, CredentialStatus.evm.bytecode.object, deployer);
  const credStatus = await statusFactory.deploy(await trust.getAddress(), issuerIdHash);
  await credStatus.waitForDeployment();

  const acc = new ethers.Wallet(ACC_PRIVKEY, provider);
  const anchorFactory = new ethers.ContractFactory(AccumulatorAnchor.abi, AccumulatorAnchor.evm.bytecode.object, deployer);
  const anchor = await anchorFactory.deploy(await acc.getAddress());
  await anchor.waitForDeployment();

  const addresses = {
    chainId: 1337,
    rpcUrl: RPC_URL,
    issuer: { issuerId, issuerIdHash, issuerKey },
    contracts: {
      TrustRegistry: await trust.getAddress(),
      CredentialStatus: await credStatus.getAddress(),
      AccumulatorAnchor: await anchor.getAddress()
    },
    consortiumMembers: members
  };

  fs.writeFileSync(outPath, JSON.stringify(addresses, null, 2));
  console.log("Deployed. Wrote", outPath);
  console.log(addresses);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
