// Small helpers to build screens. Text is always set as text, never as HTML.
import { RuleError, UnknownResultError } from "./chain.ts";
import { MAX_PESOS, cleanPhone, formatPesos, parsePesos } from "./rules.ts";

type Child = Node | string | null | false | undefined;
type Props = Record<string, string | number | boolean | EventListener | undefined>;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (typeof value === "function") element.addEventListener(key, value);
    else if (value === true) element.setAttribute(key, "");
    else if (value !== false && value !== undefined) element.setAttribute(key, String(value));
  }
  element.append(...children.filter((child): child is Node | string => Boolean(child)));
  return element;
}

const app = document.querySelector<HTMLElement>("#app")!;
const offlineBar = document.querySelector<HTMLElement>("#offline")!;
let shownTitle = "";

export const show = (title: string, ...children: Child[]): void => render(title, null, children);

/** A screen one step deeper, with the way back at the top. */
export const showStep = (title: string, onBack: () => void, ...children: Child[]): void =>
  render(title, h("button", { type: "button", class: "back", click: onBack }, icon("back"), "Back"), children);

function render(title: string, back: Node | null, children: Child[]): void {
  const heading = h("h1", { tabindex: -1 }, title);
  app.replaceChildren(...(back ? [back] : []), heading, ...children.filter((child): child is Node | string => Boolean(child)));
  if (title === shownTitle) return;
  shownTitle = title;
  heading.focus();
  window.scrollTo(0, 0);
}

export function setOffline(message: string | null): void {
  offlineBar.hidden = message === null;
  offlineBar.textContent = message;
}

export const text = (content: string, className?: string) => h("p", { class: className }, content);
export const big = (content: string) => text(content, "big");
export const card = (...children: Child[]) => h("div", { class: "card" }, ...children);
export const warmCard = (...children: Child[]) => h("div", { class: "card warm" }, ...children);
export const list = (items: string[]) => h("ul", {}, ...items.map((item) => h("li", {}, item)));
export const actions = (...children: Child[]) => h("div", { class: "actions" }, ...children, warning());
const warning = () => h("p", { class: "warning", role: "alert", hidden: true });

type Kind = "main" | "quiet";
export const link = (label: string, onClick: () => void, kind?: Kind) =>
  h("button", { type: "button", class: kind, click: onClick }, label);

const ICONS = {
  back: "M15 5l-7 7 7 7",
  home: "M4 11l8-7 8 7v9h-5v-6H9v6H4z",
  payments: "M5 4h14v16l-3.5-2-3.5 2-3.5-2L5 20zM9 9h6M9 13h6",
  regular: "M5 11a7 7 0 0112-4l2 2M19 4v5h-5M19 13a7 7 0 01-12 4l-2-2M5 20v-5h5",
  rules: "M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z",
  phone: "M8 4l2.5 4.5L8.700 10.500c1 2 2.800 3.800 4.800 4.800l2-1.800L20 16c0 3-1.500 4-3.500 4C10 20 4 14 4 7.500 4 5.500 5 4 8 4z",
  wait: "M12 4a8 8 0 100 16 8 8 0 000-16zM12 8v4.500l3 2",
  ok: "M5 12.500l4.500 4.500L19 7.500",
  no: "M7 7l10 10M17 7L7 17",
};
export type IconName = keyof typeof ICONS;

/** Decoration only: a label always stands next to it. */
export function icon(name: IconName): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", ICONS[name]);
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "24");
  svg.setAttribute("height", "24");
  svg.setAttribute("class", "icon");
  svg.setAttribute("aria-hidden", "true");
  svg.append(path);
  return svg;
}

export type Tone = "ok" | "wait" | "no";
export const chip = (tone: Tone, label: string) => h("span", { class: `chip ${tone}` }, icon(tone), label);

export const avatar = (name: string) => h("span", { class: "avatar", "aria-hidden": "true" }, name.charAt(0).toUpperCase());

/** One line of money: who, how it ended, and how much. */
export const moneyRow = (name: string, amount: bigint, tone: Tone, state: string, details: Child[] = [], sign = "") =>
  h("div", { class: "row" },
    avatar(name),
    h("div", { class: "who" }, h("strong", {}, name), ...details),
    h("strong", { class: "amount" }, `${sign}${formatPesos(amount)}`),
    h("div", { class: "state" }, chip(tone, state)));

/** Shows how much is left. The words next to it carry the same meaning. */
export function meter(part: bigint, whole: bigint) {
  const bar = h("span", {});
  bar.style.width = `${whole > 0n ? Number((part * 100n) / whole) : 0}%`;
  return h("div", { class: "meter", "aria-hidden": "true" }, bar);
}

export const section = (title: string, ...children: Child[]) => h("section", {}, h("h2", {}, title), ...children);

/** A button that talks to the network. It cannot be pressed twice while it works. */
export const action = (label: string, work: () => Promise<void>, { main = false, quiet = false, disabled = false } = {}) =>
  h("button", { type: "button", class: main ? "main" : quiet && "quiet", disabled, click: (event) => void run(event.currentTarget as HTMLElement, work) }, label);

export const call = (name: string, phone: string, onCall = () => {}, main = true) =>
  h("a", { class: main ? "button main" : "button", href: `tel:${phone}`, click: onCall }, icon("phone"), `Call ${name}`);

/** Opens the phone's share sheet with a ready message. Without one, it copies the message and shows it. */
export function shareButton(label: string, person: string, message: string, url: string, kind?: Kind) {
  const result = h("p", { role: "status", hidden: true });
  const share = async () => {
    let note = `Copied. Paste it in your chat with ${person}:`;
    try {
      if (navigator.share) return await navigator.share({ text: message, url });
      await navigator.clipboard.writeText(`${message} ${url}`);
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      note = `Copy this and send it to ${person}:`;
    }
    result.replaceChildren(note, h("br"), `${message} ${url}`);
    result.hidden = false;
  };
  return h("div", { class: "actions" }, link(label, () => void share(), kind), result);
}

export function form(submitLabel: string, onSubmit: () => Promise<void>, ...children: Child[]) {
  const submit = h("button", { type: "submit", class: "main" }, submitLabel);
  const onSubmitEvent = (event: Event) => {
    event.preventDefault();
    void run(submit, onSubmit);
  };
  return h("form", { novalidate: true, submit: onSubmitEvent }, ...children, warning(), submit);
}

export const field = (label: string, input: HTMLInputElement) => h("label", { class: "field" }, label, input);

/** Pesos are typed big, with the sign already there. */
export const pesoField = (label: string, input: HTMLInputElement) =>
  h("label", { class: "field" }, label, h("span", { class: "pesos" }, h("span", { "aria-hidden": "true" }, "₱"), input));

export const textInput = (props: Props = {}) => h("input", { type: "text", autocomplete: "off", ...props });

/** Something the person typed needs fixing. The message is ready to show. */
export class InputError extends Error {}

export function readPesos(input: HTMLInputElement, min = 1): number {
  const pesos = parsePesos(input.value, min);
  if (pesos === null) throw new InputError(`Type an amount from ₱${min} to ₱${MAX_PESOS.toLocaleString("en-US")}, without cents.`);
  return pesos;
}

export function readPhone(input: HTMLInputElement): string {
  const phone = cleanPhone(input.value);
  if (!phone) throw new InputError("Check the phone number. Example: +63 917 123 4567");
  return phone;
}

function explain(error: unknown): string {
  if (error instanceof InputError || error instanceof RuleError) return error.message;
  console.error(error);
  if (error instanceof UnknownResultError) return "The signal is weak, so we can’t see the result yet. Go back and check before you try again.";
  if (!navigator.onLine) return "You’re offline. Nothing was sent.";
  return "That didn’t work. Nothing was sent. Please try again.";
}

let busy = false;
export const isBusy = (): boolean => busy;

async function run(button: HTMLElement, work: () => Promise<void>): Promise<void> {
  if (busy) return;
  busy = true;
  const label = button.textContent;
  const buttons = [...app.querySelectorAll<HTMLButtonElement>("button:enabled")];
  const message = button.parentElement?.querySelector<HTMLElement>(".warning");
  for (const each of buttons) each.disabled = true;
  if (message) message.hidden = true;
  button.textContent = "One moment…";
  button.classList.add("working");
  try {
    if (!navigator.onLine) throw new Error("offline");
    await work();
  } catch (error) {
    if (message) {
      message.textContent = explain(error);
      message.hidden = false;
      message.scrollIntoView({ block: "nearest" });
    }
  } finally {
    busy = false;
    button.textContent = label;
    button.classList.remove("working");
    for (const each of buttons) each.disabled = false;
  }
}
