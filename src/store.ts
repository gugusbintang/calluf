// What this phone remembers. Keys stay on the device; phone numbers never reach the blockchain.
import { Keypair } from "@stellar/stellar-sdk";
import { CONTRACT_ID } from "./chain.ts";
import type { Contact } from "./rules.ts";

export type ParentRecord = { secret: string; name: string; seenResult: number };
export type ChildRecord = { secret: string; me: Contact; parent: { name: string; phone: string }; joined: boolean; /** The last big payment this person has seen the end of. */ seenResult?: number };

type Shape = {
  parent: ParentRecord;
  child: ChildRecord;
  contacts: Record<string, Contact>;
  /** Requests for which the call button was pressed, such as "child:3". */
  called: string[];
  /** Names for accounts that the parent typed in. */
  payees: Record<string, string>;
  /** On the child's phone: what the parent calls an account. */
  labels: Record<string, string>;
  /** What each send was for, by send number. */
  notes: Record<string, string>;
};

/** A new contract starts empty, so records from an older one must not mix in. */
const scoped = (key: string): string => `${CONTRACT_ID.slice(0, 8)}-${key}`;

export function load<K extends keyof Shape>(key: K): Shape[K] | null {
  const text = localStorage.getItem(scoped(key));
  return text ? (JSON.parse(text) as Shape[K]) : null;
}

export const save = <K extends keyof Shape>(key: K, value: Shape[K]): void => localStorage.setItem(scoped(key), JSON.stringify(value));

export const newSecret = (): string => Keypair.random().secret();

export function rememberContact(address: string, contact: Contact): void {
  save("contacts", { ...load("contacts"), [address]: contact });
}

export const rememberPayee = (address: string, name: string): void => save("payees", { ...load("payees"), [address]: name });
export const rememberLabel = (address: string, name: string): void => save("labels", { ...load("labels"), [address]: name });
export const rememberNote = (id: number, note: string): void => save("notes", { ...load("notes"), [id]: note });

export const hasCalled = (key: string): boolean => (load("called") ?? []).includes(key);
/** A new request needs a new call, also when it asks for the same amount as an old one. */
export const forgetCalls = (isOver: (key: string) => boolean): void => save("called", (load("called") ?? []).filter((key) => !isOver(key)));
export const markCalled = (key: string): void => save("called", [...(load("called") ?? []), key]);

/** The last status, for when there is no signal. JSON has no bigint, so those are marked. */
export function saveSnapshot(key: string, value: unknown): void {
  localStorage.setItem(scoped(key), toText({ at: Date.now(), value }));
}

export function loadSnapshot<T>(key: string): { at: number; value: T } | null {
  const text = localStorage.getItem(scoped(key));
  return text ? JSON.parse(text, (_, value) => (typeof value === "string" && /^-?\d+n$/.test(value) ? BigInt(value.slice(0, -1)) : value)) : null;
}

export const toText = (value: unknown): string =>
  JSON.stringify(value, (_, part) => (typeof part === "bigint" ? `${part}n` : part));
