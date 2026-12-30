export type Page<T> = {
  name: string;
  load(): Promise<T | null>;
  update(value: T | null): void;
  draw(): void;
  /** False while a form is open, so a refresh never wipes what someone is typing. */
  isLive(): boolean;
  /** Extra values that should redraw the page when they change. */
  key(): unknown[];
};

export const PROTECTION_LIMITS = [
  "Money in GCash or a bank is not protected by Calluf.",
  "A patient scammer can wait until the waiting time is over.",
  "Calluf cannot prove that a call really happened.",
  "The trusted person can make mistakes. They can see and delay a big send, but they can’t take the money.",
  "Amounts and account numbers are on a public record, without names or phone numbers.",
  "Only one big send can wait at a time. Finish or cancel it before the next one.",
];
