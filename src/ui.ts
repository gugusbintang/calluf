// Small helpers to build screens. Text is always set as text, never as HTML.
import { RuleError, UnknownResultError } from "./chain.ts";
import { MAX_PESOS, cleanPhone, parsePesos } from "./rules.ts";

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

export function show(title: string, ...children: Child[]): void {
  const heading = h("h1", { tabindex: -1 }, title);
  app.replaceChildren(heading, ...children.filter((child): child is Node | string => Boolean(child)));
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

export const link = (label: string, onClick: () => void, main = false) =>
  h("button", { type: "button", class: main && "main", click: onClick }, label);

/** A button that talks to the network. It cannot be pressed twice while it works. */
export const action = (label: string, work: () => Promise<void>, { main = false, disabled = false } = {}) =>
  h("button", { type: "button", class: main && "main", disabled, click: (event) => void run(event.currentTarget as HTMLElement, work) }, label);

export const call = (name: string, phone: string, onCall = () => {}, main = true) =>
  h("a", { class: main ? "button main" : "button", href: `tel:${phone}`, click: onCall }, `Call ${name}`);

export function form(submitLabel: string, onSubmit: () => Promise<void>, ...children: Child[]) {
  const submit = h("button", { type: "submit", class: "main" }, submitLabel);
  const onSubmitEvent = (event: Event) => {
    event.preventDefault();
    void run(submit, onSubmit);
  };
  return h("form", { novalidate: true, submit: onSubmitEvent }, ...children, warning(), submit);
}

export const field = (label: string, input: HTMLInputElement) => h("label", { class: "field" }, label, input);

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
    for (const each of buttons) each.disabled = false;
  }
}
