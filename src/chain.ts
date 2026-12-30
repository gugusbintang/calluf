// The only file that talks to Stellar testnet.
import { Account, Address, Contract, Keypair, Networks, TransactionBuilder, nativeToScVal, rpc, scValToNative, type xdr } from "@stellar/stellar-sdk";

export const CONTRACT_ID: string = import.meta.env?.VITE_CONTRACT_ID ?? "CASU4TJWVBVTQIAGLR6Q7PQL4WOPQYLOMIGZKJ4NNMPF63SUTDTKPJHT";
const FRIENDBOT_URL = "https://friendbot.stellar.org";
const FEE = "1000000";
const TX_TIMEOUT_SECONDS = 30;

export const server = new rpc.Server("https://soroban-testnet.stellar.org");

export const Outcome = { Approved: 0, Rejected: 1, Released: 2, Cancelled: 3, Sent: 4, Regular: 5 } as const;

export type Hold = { id: number; to: string; amount: bigint; first_time: boolean; ready_at: bigint };
export type Change = { rule: ["Limit", bigint] | ["Trusted", string]; accepted: boolean; ready_at: bigint };
export type Payment = { id: number; to: string; amount: bigint; at: bigint; outcome: number };
/** `limit` is 0 until it starts. `wanted` is a limit that still waits, and `ready_at` is 0 until the trusted person says yes.
 *  When both limits are 0, the trusted person stopped it. */
export type Regular = { to: string; limit: bigint; spent: bigint; wanted: bigint; ready_at: bigint };
export type Wallet = {
  trusted: string;
  active: boolean;
  balance: bigint;
  limit: bigint;
  spent: bigint;
  next_id: number;
  hold: Hold | null;
  change: Change | null;
  resolved: Payment | null;
  received: { from: string; amount: bigint; at: bigint } | null;
  regulars: Regular[];
};
export type Status = { wallet: Wallet; now: bigint; delay: bigint };

/** Matches `enum Error` in the contract. */
const CONTRACT_ERRORS: Record<number, string> = {
  101: "This wallet is not set up yet.",
  102: "Calluf is already set up.",
  103: "Your person has not said yes yet.",
  104: "This invite is already used. Ask for a new one.",
  105: "Please check the amount.",
  106: "Money cannot go to this account.",
  107: "You don’t have enough money for this.",
  108: "This was already sent. Nothing was sent twice.",
  109: "One big send is already waiting. Finish that one first.",
  110: "This request is no longer waiting.",
  111: "It’s a little too early. Try again in a moment.",
  112: "This invite is no longer open.",
  113: "You have 10 regular payments. Remove one first.",
  114: "This request has changed. Go back and check it again.",
};

/** A rule said no. The message is ready to show. */
export class RuleError extends Error {
  readonly code: number;
  constructor(code: number) {
    super(CONTRACT_ERRORS[code]);
    this.code = code;
  }
}

/** The transaction left this device, but we could not see the result. */
export class UnknownResultError extends Error {}

const NO_WALLET = 101;

function toError(message: string): Error {
  for (const [, code] of message.matchAll(/Error\(Contract, #(\d+)\)/g)) {
    if (Number(code) in CONTRACT_ERRORS) return new RuleError(Number(code));
  }
  return new Error(message);
}

const address = (value: string) => new Address(value).toScVal();
const u32 = (value: number) => nativeToScVal(value, { type: "u32" });
const i128 = (value: bigint) => nativeToScVal(value, { type: "i128" });

function buildCall(source: Account, method: string, args: xdr.ScVal[]) {
  return new TransactionBuilder(source, { fee: FEE, networkPassphrase: Networks.TESTNET })
    .addOperation(new Contract(CONTRACT_ID).call(method, ...args))
    .setTimeout(TX_TIMEOUT_SECONDS)
    .build();
}

const READER = Keypair.random().publicKey();

/** Reads through a simulation: free, and needs no account. */
async function read(method: string, args: xdr.ScVal[]) {
  const result = await server.simulateTransaction(buildCall(new Account(READER, "0"), method, args));
  if (!rpc.Api.isSimulationSuccess(result) || !result.result) {
    throw toError("error" in result ? result.error : `No result from ${method}`);
  }
  return scValToNative(result.result.retval);
}

/** Null when this owner has no wallet yet. */
export async function getStatus(owner: string): Promise<Status | null> {
  try {
    const { wallet, now, delay } = await read("status", [address(owner)]);
    // The contract sends these as lists with one item or none.
    const [hold, change, resolved, received] = [wallet.hold, wallet.change, wallet.resolved, wallet.received].map((items) => items[0] ?? null);
    return { wallet: { ...wallet, hold, change, resolved, received }, now, delay };
  } catch (error) {
    if (error instanceof RuleError && error.code === NO_WALLET) return null;
    throw error;
  }
}

/** Oldest first, up to 50. */
export const getHistory = (owner: string): Promise<Payment[]> => read("history", [address(owner)]);

export const getOwnerOf = async (trusted: string): Promise<string | null> =>
  (await read("owner_of", [address(trusted)])) ?? null;

/** Opens a testnet account if there is none, so nobody has to buy anything to pay network fees. */
export async function ensureAccount(user: string): Promise<void> {
  const exists = () => server.getAccount(user).then(() => true, () => false);
  if (await exists()) return;
  const response = await fetch(`${FRIENDBOT_URL}?addr=${user}`);
  // Friendbot also refuses when another tab has just opened the account.
  if (!response.ok && !(await exists())) throw new Error(`Friendbot answered ${response.status}`);
}

export async function write(keypair: Keypair, method: string, args: xdr.ScVal[]): Promise<void> {
  await ensureAccount(keypair.publicKey());
  const call = buildCall(await server.getAccount(keypair.publicKey()), method, args);
  const simulation = await server.simulateTransaction(call);
  if (rpc.Api.isSimulationError(simulation)) throw toError(simulation.error);

  const transaction = rpc.assembleTransaction(call, simulation).build();
  transaction.sign(keypair);
  let result;
  try {
    const sent = await server.sendTransaction(transaction);
    if (sent.status === "ERROR" || sent.status === "TRY_AGAIN_LATER") throw new Error(`Transaction ${sent.hash}: ${sent.status}`);
    result = await server.pollTransaction(sent.hash, { attempts: TX_TIMEOUT_SECONDS });
  } catch (error) {
    throw new UnknownResultError(String(error));
  }
  if (result.status === rpc.Api.GetTransactionStatus.NOT_FOUND) throw new UnknownResultError("No result yet");
  if (result.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error(`Transaction ${result.txHash} failed`);
}

const self = (keypair: Keypair) => address(keypair.publicKey());

// Parent
export const setUp = (parent: Keypair, trusted: string, limit: bigint) =>
  write(parent, "setup", [self(parent), address(trusted), i128(limit)]);

export async function sendMoney(parent: Keypair, id: number, to: string, amount: bigint) {
  await ensureAccount(to);
  await write(parent, "send", [self(parent), u32(id), address(to), i128(amount)]);
}

export const release = (parent: Keypair, id: number) => write(parent, "release", [self(parent), u32(id)]);
export const cancel = (parent: Keypair, id: number) => write(parent, "cancel", [self(parent), u32(id)]);
export const changeLimit = (parent: Keypair, limit: bigint) => write(parent, "change_limit", [self(parent), i128(limit)]);
export const changeTrusted = (parent: Keypair, trusted: string) => write(parent, "change_trusted", [self(parent), address(trusted)]);
export const cancelChange = (parent: Keypair) => write(parent, "cancel_change", [self(parent)]);
export const askRegular = (parent: Keypair, to: string, limit: bigint) => write(parent, "ask_regular", [self(parent), address(to), i128(limit)]);
export const removeRegular = (parent: Keypair, to: string) => write(parent, "remove_regular", [self(parent), address(to)]);

// Trusted person
export const accept = (child: Keypair, owner: string) => write(child, "accept", [self(child), address(owner)]);
export const deposit = (child: Keypair, owner: string, amount: bigint) => write(child, "deposit", [address(owner), i128(amount)]);
export const approve = (child: Keypair, owner: string, id: number) => write(child, "approve", [address(owner), u32(id)]);
export const reject = (child: Keypair, owner: string, id: number) => write(child, "reject", [address(owner), u32(id)]);
export const acceptRegular = (child: Keypair, owner: string, to: string, limit: bigint) =>
  write(child, "accept_regular", [address(owner), address(to), i128(limit)]);
export const declineRegular = (child: Keypair, owner: string, to: string) => write(child, "decline_regular", [address(owner), address(to)]);
export const stopRegular = (child: Keypair, owner: string, to: string) => write(child, "stop_regular", [address(owner), address(to)]);
