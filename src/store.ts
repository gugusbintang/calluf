// What this phone remembers. Keys stay on the device; phone numbers never reach the blockchain.
import { Keypair } from "@stellar/stellar-sdk";
import type { Contact } from "./rules.ts";

export type ParentRecord = { secret: string; name: string; seenResult: number };
export type ChildRecord = { secret: string; me: Contact; parent: { name: string; phone: string }; joined: boolean };

type Shape = {
  parent: ParentRecord;
  child: ChildRecord;
  contacts: Record<string, Contact>;
  /** Requests for which the call button was pressed, such as "child:3". */
  called: string[];
};

export function load<K extends keyof Shape>(key: K): Shape[K] | null {
  const text = localStorage.getItem(key);
  return text ? (JSON.parse(text) as Shape[K]) : null;
}

export const save = <K extends keyof Shape>(key: K, value: Shape[K]): void => localStorage.setItem(key, JSON.stringify(value));

export const newSecret = (): string => Keypair.random().secret();

export function rememberContact(address: string, contact: Contact): void {
  save("contacts", { ...load("contacts"), [address]: contact });
}

export const hasCalled = (key: string): boolean => (load("called") ?? []).includes(key);
export const markCalled = (key: string): void => save("called", [...(load("called") ?? []), key]);

/** The last status, for when there is no signal. JSON has no bigint, so those are marked. */
export function saveSnapshot(key: string, value: unknown): void {
  localStorage.setItem(key, toText({ at: Date.now(), value }));
}

export function loadSnapshot<T>(key: string): { at: number; value: T } | null {
  const text = localStorage.getItem(key);
  return text ? JSON.parse(text, (_, value) => (typeof value === "string" && /^-?\d+n$/.test(value) ? BigInt(value.slice(0, -1)) : value)) : null;
}

export const toText = (value: unknown): string =>
  JSON.stringify(value, (_, part) => (typeof part === "bigint" ? `${part}n` : part));
