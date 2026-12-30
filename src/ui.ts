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

export const show = (title: string, ...children: Child[]): void => render(title, [heading(title), ...children]);

/** A screen one step deeper, with the way back at the top. */
export const showStep = (title: string, onBack: () => void, ...children: Child[]): void =>
  render(title, [h("button", { type: "button", class: "back", click: onBack }, icon("back"), "Back"), heading(title), ...children]);

/** The home screen: the title and the money sit together in the green area. */
export const showHero = (title: string, hero: Child[], ...children: Child[]): void =>
  render(title, [h("div", { class: "hero" }, heading(title), ...hero), ...children]);

/** The front page: words on one side, an example on the other. */
export const showFront = (title: string, pitch: Child[], ...example: Child[]): void =>
  render(title, [h("div", { class: "front" }, h("div", { class: "pitch" }, heading(title), ...pitch), h("div", { class: "actions" }, ...example))]);

const heading = (title: string) => h("h1", { tabindex: -1 }, title);

function render(title: string, children: Child[]): void {
  app.replaceChildren(...children.filter((child): child is Node | string => Boolean(child)));
  if (title === shownTitle) return;
  shownTitle = title;
  app.querySelector("h1")?.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

export function setOffline(message: string | null): void {
  offlineBar.hidden = message === null;
  offlineBar.textContent = message;
}

export const text = (content: string, className?: string) => h("p", { class: className }, content);
export const big = (content: string) => text(content, "big");
export const panel = (...children: Child[]) => h("div", { class: "panel" }, ...children);
/** Something is waiting for an answer. */
export const notice = (...children: Child[]) => h("div", { class: "notice" }, ...children);
/** Something may be wrong. */
export const alarm = (...children: Child[]) => h("div", { class: "notice stop" }, ...children);
export const rows = (...children: Child[]) => h("div", { class: "rows" }, ...children);
export const pair = (...children: Child[]) => h("div", { class: "pair" }, ...children);

export type Fact = [label: string, value: string, detail?: string | null] | null | false | undefined;
/** Label and value pairs. Empty ones are left out. */
export const facts = (...items: Fact[]) =>
  h("dl", {}, ...items.map((item) => item && h("div", {}, h("dt", {}, item[0]), h("dd", {}, item[1], item[2] && h("small", {}, item[2])))));
export const list = (items: string[]) => h("ul", {}, ...items.map((item) => h("li", {}, item)));
export const actions = (...children: Child[]) => h("div", { class: "actions" }, ...children, warning());
const warning = () => h("p", { class: "warning", role: "alert", hidden: true });

type Kind = "main" | "quiet";
export const link = (label: string, onClick: () => void, kind?: Kind) =>
  h("button", { type: "button", class: kind, click: onClick }, label);

const ICONS = {
  back: "M15 5l-7 7 7 7",
  home: "M4 11l8-7 8 7v9h-5v-6H9v6H4z",
  history: "M4 12a8 8 0 102.500-5.800L4 8.500M4 4v4.500h4.500M12 8v4.500l3 2",
  next: "M9 5l7 7-7 7",
  bills: "M6 3h9l4 4v14H6zM14 3v5h5M9 12h6M9 16h6",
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
export const state = (tone: Tone, label: string) => h("span", { class: `state ${tone}` }, icon(tone), label);

export const avatar = (name: string) => h("span", { class: "avatar", "aria-hidden": "true" }, name.replace(/^account /, "").charAt(0).toUpperCase());

/** A person or a payment. With `onClick`, the whole line is a button. */
export function row(name: string, details: Child[], end?: Child, onClick?: () => void) {
  const content = [avatar(name), h("div", { class: "who" }, h("strong", {}, name), ...details), end];
  return onClick
    ? h("button", { type: "button", class: "row", click: onClick }, ...content, icon("next"))
    : h("div", { class: "row" }, ...content);
}

export const amountText = (amount: bigint, sign = "") => h("span", { class: "amount" }, `${sign}${formatPesos(amount)}`);

/** Proof of what happened, laid out like the receipts people already share in chats. */
export const receipt = (tone: Tone, label: string, amount: bigint, ...items: Fact[]) =>
  h("div", { class: "panel receipt" }, h("div", { class: "total" }, state(tone, label), big(formatPesos(amount))), facts(...items));

/** `now` is the step to do next. Earlier steps are done. */
export const steps = (now: number, ...items: [title: string, detail: string][]) =>
  h("ol", { class: "steps" }, ...items.map(([title, detail], index) =>
    h("li", { class: index < now ? "done" : index === now && "now", "aria-current": index === now && "step" },
      h("span", { class: "dot", "aria-hidden": "true" }, index < now ? icon("ok") : String(index + 1)),
      h("div", {}, h("strong", {}, title), detail))));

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
export function shareButton(label: string, person: string, message: string, url = "", kind?: Kind) {
  const whole = [message, url].filter(Boolean).join(" ");
  const result = h("p", { role: "status", hidden: true });
  const share = async () => {
    let note = `Copied. Paste it in your chat with ${person}:`;
    try {
      if (navigator.share) return await navigator.share({ text: whole });
      await navigator.clipboard.writeText(whole);
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      note = `Copy this and send it to ${person}:`;
    }
    result.replaceChildren(note, h("br"), whole);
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
