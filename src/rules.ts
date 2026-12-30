// Money, invites and wording. Nothing here touches the network or the page.
import { StrKey } from "@stellar/stellar-sdk";

/** Practice rate: 1 peso = 0.0172 dollars. Whole pesos always convert exactly. */
const UNITS_PER_PESO = 172_000n;
const UNITS_PER_DOLLAR = 10_000_000n;

/** The contract treats this limit as "protection is off". */
export const OFF = 2n ** 127n - 1n;
export const DEFAULT_LIMIT = 5_000;
export const MAX_PESOS = 100_000;

export const toUnits = (pesos: number): bigint => BigInt(pesos) * UNITS_PER_PESO;
export const formatPesos = (units: bigint): string => `₱${(units / UNITS_PER_PESO).toLocaleString("en-US")}`;
export const formatDollars = (units: bigint): string =>
  `$${(Number(units) / Number(UNITS_PER_DOLLAR)).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const RATE_TEXT = `Practice rate: $1 = ₱${(Number(UNITS_PER_DOLLAR) / Number(UNITS_PER_PESO)).toFixed(2)}`;

/** Whole pesos between `min` and the maximum, or null. Accepts "5,000" and "₱5000". */
export function parsePesos(text: string, min = 1): number | null {
  const digits = text.replace(/[₱,\s]/g, "");
  if (!/^\d{1,9}$/.test(digits)) return null;
  const pesos = Number(digits);
  return pesos >= min && pesos <= MAX_PESOS ? pesos : null;
}

export type Contact = { name: string; phone: string; zone: string };
/** Travels in the link's # part, which browsers never send to a server. */
export type Invite = { trusted: string; from: Contact; parentName: string };

export const cleanName = (text: string): string => text.trim().replace(/\s+/g, " ").slice(0, 30);

export function cleanPhone(text: string): string | null {
  const phone = text.replace(/[\s().-]/g, "");
  return /^\+?\d{6,15}$/.test(phone) ? phone : null;
}

const isZone = (zone: string): boolean => {
  try {
    return Boolean(new Intl.DateTimeFormat("en-US", { timeZone: zone }));
  } catch {
    return false;
  }
};

export function encodeInvite({ trusted, from, parentName }: Invite): string {
  return new URLSearchParams({ invite: trusted, name: from.name, phone: from.phone, zone: from.zone, for: parentName }).toString();
}

/** Anyone can craft a link, so every part is checked. */
export function decodeInvite(hash: string): Invite | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const get = (key: string) => params.get(key) ?? "";
  const phone = cleanPhone(get("phone"));
  const name = cleanName(get("name"));
  if (!StrKey.isValidEd25519PublicKey(get("invite")) || !phone || !name || !isZone(get("zone"))) return null;
  return { trusted: get("invite"), from: { name, phone, zone: get("zone") }, parentName: cleanName(get("for")) || "there" };
}

/** What a parent calls an account. It travels in the message to the child, so it never reaches the blockchain. */
export type PayeeLabel = { address: string; name: string };

export const encodeLabel = ({ address, name }: PayeeLabel): string => `child&${new URLSearchParams({ to: address, as: name })}`;

/** Anyone can craft this link too, so the child only sees the name as something the parent said. */
export function decodeLabel(hash: string): PayeeLabel | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const address = params.get("to") ?? "";
  const name = cleanName(params.get("as") ?? "");
  return name && StrKey.isValidEd25519PublicKey(address) ? { address, name } : null;
}

/** Practice accounts on testnet that stand in for people a parent pays. */
export const PRACTICE_PAYEES = [
  { name: "Nena’s store", address: "GAQ3WM6FPPS7YHXIE2ZTGSAYIZG4XUOLOYP2EEHRWPTNU2Q4NVAWWOMG" },
  { name: "Landlord", address: "GD4BBYV6HJESL6QEQPFDHMP2ZQGZFBKBDDV2KD25JTYBTFTOF2NJ3EEC" },
  { name: "Seller from a chat message", address: "GA5I745RM6AFJDWBZUEMOSRCNK26AGGCIKGSUUOCDTKMPWSBGYRJUU4H" },
];

/** `saved` holds the names this phone gave to other accounts. */
export const payeeName = (address: string, saved: Record<string, string> = {}): string =>
  PRACTICE_PAYEES.find((payee) => payee.address === address)?.name ?? saved[address] ?? `account ${shortAccount(address)}`;

export const shortAccount = (address: string): string => `${address.slice(0, 4)}…${address.slice(-4)}`;
export const isPractice = (address: string): boolean => PRACTICE_PAYEES.some((payee) => payee.address === address);

export const isAccount = (address: string): boolean => StrKey.isValidEd25519PublicKey(address);

export function formatWait(seconds: number): string {
  const [size, unit] = seconds >= 7_200 ? [3_600, "hour"] : seconds >= 60 ? [60, "minute"] : [1, "second"];
  const count = Math.ceil(seconds / size);
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

export const formatClock = (date: Date, zone?: string): string =>
  date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: zone });

/** Late evening to early morning, when a call may wake someone. */
export function isNight(date: Date, zone?: string): boolean {
  const hour = Number(date.toLocaleTimeString("en-US", { hour: "numeric", hourCycle: "h23", timeZone: zone }));
  return hour >= 22 || hour < 7;
}

export function formatDay(date: Date, today = new Date()): string {
  const midnight = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const days = Math.round((midnight(today) - midnight(date)) / 86_400_000);
  const day = days === 0 ? "today" : days === 1 ? "yesterday" : days === -1 ? "tomorrow" : date.toLocaleDateString("en-US", { month: "long", day: "numeric" });
  return `${day}, ${formatClock(date)}`;
}

/** When a wait ends. Rounded up to a full minute, so the screen never promises a time that is too early. */
export const formatReady = (seconds: bigint, today?: Date): string => formatDay(new Date(Math.ceil(Number(seconds) / 60) * 60_000), today);

/** The number of a send, as people quote it on the phone. */
export const reference = (id: number): string => `No. ${String(id).padStart(4, "0")}`;

export function greeting(hour: number): string {
  return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
}
