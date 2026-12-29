// Deploys the contract to testnet with a throwaway account:
//   npm run contract:deploy -- contracts/out/calluf.wasm 120      waits take 2 minutes, for demos
//   npm run contract:deploy -- contracts/out/calluf.wasm 86400    waits take 24 hours
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { Address, Asset, Keypair, Networks, Operation, TransactionBuilder, hash, nativeToScVal, rpc, type xdr } from "@stellar/stellar-sdk";
import { ensureAccount, server } from "../src/chain.ts";

const [wasmPath, delay] = process.argv.slice(2);
if (!wasmPath || !/^\d+$/.test(delay ?? "")) throw new Error("Usage: <path to .wasm> <wait in seconds>");

const deployer = Keypair.random();
const wasm = readFileSync(wasmPath);
/** Test XLM plays the role of dollars. A real release would pass the USDC contract here. */
const practiceMoney = Asset.native().contractId(Networks.TESTNET);

async function submit(operation: xdr.Operation) {
  const account = await server.getAccount(deployer.publicKey());
  const transaction = new TransactionBuilder(account, { fee: "1000000", networkPassphrase: Networks.TESTNET })
    .addOperation(operation)
    .setTimeout(60)
    .build();
  const prepared = await server.prepareTransaction(transaction);
  prepared.sign(deployer);
  const sent = await server.sendTransaction(prepared);
  const result = await server.pollTransaction(sent.hash, { attempts: 60 });
  if (result.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error(`Transaction ${sent.hash}: ${result.status}`);
  return result;
}

await ensureAccount(deployer.publicKey());
await submit(Operation.uploadContractWasm({ wasm }));
const created = await submit(
  Operation.createCustomContract({
    address: Address.fromString(deployer.publicKey()),
    wasmHash: hash(wasm),
    salt: randomBytes(32),
    constructorArgs: [Address.fromString(practiceMoney).toScVal(), nativeToScVal(delay, { type: "u64" })],
  }),
);
console.log(Address.fromScVal(created.returnValue!).toString());
