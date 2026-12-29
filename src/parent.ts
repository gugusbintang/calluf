// The parent's screens: use small amounts freely, call before a big one.
import { Keypair } from "@stellar/stellar-sdk";
import * as chain from "./chain.ts";
import { Outcome, type Hold, type Payment, type Regular, type Status, type Wallet } from "./chain.ts";
import {
  DEFAULT_LIMIT, OFF, PRACTICE_PAYEES, RATE_TEXT, type Contact, type Invite,
  cleanName, formatClock, formatDay, formatDollars, formatPesos, formatReady, formatWait, greeting, isAccount, payeeName, toUnits,
} from "./rules.ts";
import * as store from "./store.ts";
import { InputError, action, actions, avatar, big, call, card, chip, field, form, h, icon, link, list, meter, moneyRow, pesoField, readPesos, section, shareButton, show, showStep, text, textInput, warmCard, type IconName, type Tone } from "./ui.ts";
import { PROTECTION_LIMITS, type Page } from "./page.ts";

type Screen = "home" | "send" | "history" | "regulars" | "regular" | "rules" | "off" | "person";
type Family = Status & { history: Payment[] };

/** Screens without a form or a decision, so a refresh may redraw them. */
const LIVE_SCREENS: Screen[] = ["home", "history", "regulars"];

const TABS: [Screen, IconName, string][] = [
  ["home", "home", "Home"],
  ["history", "payments", "Payments"],
  ["regulars", "regular", "Regular"],
  ["rules", "rules", "Rules"],
];

const HISTORY_TEXT: Record<number, [Tone, string]> = {
  [Outcome.Sent]: ["ok", "Sent"],
  [Outcome.Regular]: ["ok", "Sent, regular payment"],
  [Outcome.Approved]: ["ok", "Sent after a yes"],
  [Outcome.Released]: ["ok", "Sent, you decided"],
  [Outcome.Rejected]: ["no", "Not sent, answer was no"],
  [Outcome.Cancelled]: ["no", "Not sent, you cancelled"],
};

export function parentPage(refresh: () => Promise<void>, invite: Invite | null): Page<Family> {
  let screen: Screen = "home";
  let status: Family | null = null;
  /** The parent chose to use the rest of the money while a send is held. */
  let aside = false;

  const record = () => store.load("parent")!;
  const keys = () => Keypair.fromSecret(record().secret);
  const contact = (address: string): Contact =>
    store.load("contacts")?.[address] ?? { name: "your person", phone: "", zone: "UTC" };
  const left = ({ limit, spent }: Wallet) => (limit > spent ? limit - spent : 0n);

  const nameOf = (address: string) => payeeName(address, store.load("payees") ?? {});
  /** What still goes out without a call to this account, with words for the period it counts. */
  function allowance(wallet: Wallet, to: string): { units: bigint; period: string } {
    const regular = wallet.regulars.find((each) => each.to === to && each.limit > 0n);
    if (!regular || wallet.limit === OFF) return { units: left(wallet), period: "today" };
    return { units: regular.limit > regular.spent ? regular.limit - regular.spent : 0n, period: `for ${nameOf(to)} this month` };
  }

  const dayOf = (seconds: bigint) => text(formatDay(new Date(Number(seconds) * 1000)), "soft day");
  const paymentRow = ({ id, to, amount, at, outcome }: Payment) => {
    const note = store.load("notes")?.[id];
    return moneyRow(nameOf(to), amount, ...HISTORY_TEXT[outcome], [note && text(note), dayOf(at)]);
  };

  const tabs = () =>
    h("nav", { "aria-label": "Main" },
      ...TABS.map(([target, name, label]) =>
        h("button", { type: "button", "aria-current": target === screen && "page", click: () => go(target) }, icon(name), label)));

  const messageButton = (person: Contact, message: string) =>
    shareButton(`Message ${person.name}`, person.name, `Hi ${person.name}, ${message}`, `${location.origin}/#child`);

  function go(next: Screen): void {
    screen = next;
    draw();
  }

  async function act(work: Promise<void>, next: Screen = "home"): Promise<void> {
    await work;
    screen = next;
    await refresh();
    draw();
  }

  function draw(): void {
    if (invite && (!status?.wallet.active || isNewPerson(invite))) return status?.wallet.active ? drawReplace(invite) : drawInvite(invite);
    if (!store.load("parent") || !status) return show("Ask for an invite", text("Your child sends you a link. Open it on this phone to start."));
    const { wallet } = status;
    const person = contact(wallet.trusted);
    if (!wallet.active) return drawWaiting(person);
    // A finished send comes first, so nobody sends again without knowing how the last one ended.
    if (wallet.resolved && wallet.resolved.id > record().seenResult) return drawResult(wallet.resolved, person);
    if (screen === "send") return drawSend(wallet, person);
    if (screen === "history") return drawHistory(wallet);
    if (screen === "regulars") return drawRegulars(wallet, person);
    if (screen === "regular") return drawAskRegular(person);
    if (screen === "rules") return drawRules(wallet, person);
    if (screen === "off") return drawTurnOff(person);
    if (screen === "person") return drawPersonHelp(person);
    if (wallet.hold && !aside) return drawHeld(wallet.hold, person);
    drawHome(wallet, person);
  }

  const isNewPerson = ({ trusted }: Invite) =>
    status!.wallet.trusted !== trusted && !(status!.wallet.change?.rule[0] === "Trusted" && status!.wallet.change.rule[1] === trusted);

  function drawInvite({ trusted, from, parentName }: Invite): void {
    const limit = textInput({ inputmode: "numeric", value: DEFAULT_LIMIT.toLocaleString("en-US") });
    show(
      `Hi, ${parentName}`,
      text(`${from.name} wants to help you keep your money safe.`),
      list([
        "Small sends go out at once.",
        `Big sends wait until you talk to ${from.name}.`,
        `${from.name} can never take your money.`,
      ]),
      form(
        `Start with ${from.name}`,
        async () => {
          const pesos = readPesos(limit, 100);
          const old = store.load("parent");
          store.save("parent", { secret: old?.secret ?? store.newSecret(), name: parentName, seenResult: 0 });
          store.rememberContact(trusted, from);
          await chain.setUp(keys(), trusted, toUnits(pesos));
          location.replace("#parent");
        },
        pesoField("How much can you send in 24 hours without a call?", limit),
      ),
      h("h2", {}, "What Calluf cannot do"),
      list(PROTECTION_LIMITS),
    );
  }

  function drawWaiting(person: Contact): void {
    show(
      `Waiting for ${person.name}`,
      text(`Ask ${person.name} to open Calluf and say yes. This page changes by itself.`),
      text(`You chose ${formatPesos(status!.wallet.limit)} in 24 hours without a call.`, "soft"),
    );
  }

  function drawHome(wallet: Wallet, person: Contact): void {
    const isEmpty = wallet.balance === 0n && !wallet.hold;
    const isOff = wallet.limit === OFF;
    const { received, hold } = wallet;
    const latest = [
      ...status!.history.map((payment) => ({ at: payment.at, row: () => paymentRow(payment) })),
      ...(received ? [{ at: received.at, row: () => moneyRow(contact(received.from).name, received.amount, "ok", "Money in", [dayOf(received.at)], "+") }] : []),
    ].sort((a, b) => Number(b.at - a.at)).slice(0, 3);
    show(
      `${greeting(new Date().getHours())}, ${record().name}`,
      isEmpty
        ? card(text(`No money here yet. You can still call ${person.name} about any message.`))
        : h("div", { class: "card hero" },
            text("You can use"),
            big(formatPesos(wallet.balance)),
            !isOff && meter(left(wallet), wallet.limit),
            text(isOff ? "Calluf is off. Big sends go out at once." : `${formatPesos(left(wallet))} left today without a call`)),
      hold &&
        warmCard(
          moneyRow(nameOf(hold.to), hold.amount, "wait", "Waiting, not sent yet"),
          link("See what is waiting", () => { aside = false; draw(); }),
        ),
      wallet.change && drawChangeNotice(wallet, person),
      !isEmpty && link("Send money", () => go("send"), "main"),
      h("div", { class: "person" },
        avatar(person.name),
        h("div", { class: "who" }, h("strong", {}, person.name), text(`${formatClock(new Date(), person.zone)} there`, "soft")),
        call(person.name, person.phone, undefined, isEmpty)),
      latest.length > 0 && section("Latest", h("div", { class: "rows" }, ...latest.map(({ row }) => row())), link("See all payments", () => go("history"), "quiet")),
      tabs(),
    );
  }

  function changeText({ change }: Wallet, person: Contact): string {
    const { rule, ready_at, accepted } = change!;
    if (rule[0] === "Trusted") {
      const next = contact(rule[1]).name;
      return accepted ? `${next} takes over from ${person.name} ${formatReady(ready_at)}.` : `${next} still has to say yes. The earliest start is ${formatReady(ready_at)}.`;
    }
    return rule[1] === OFF ? `Calluf turns off ${formatReady(ready_at)}.` : `Your limit goes up to ${formatPesos(rule[1])} ${formatReady(ready_at)}.`;
  }

  const drawChangeNotice = (wallet: Wallet, person: Contact) =>
    warmCard(
      text(changeText(wallet, person)),
      text(`${person.name} can see this in Calluf.`),
      actions(action("Keep things as they are", () => act(chain.cancelChange(keys())))),
    );

  /** Practice accounts first, then the accounts this parent has named. */
  function payeePicker(onChange: () => void) {
    const saved = Object.entries(store.load("payees") ?? {}).map(([address, name]) => ({ address, name }));
    const account = textInput({ spellcheck: "false" });
    const name = textInput({ maxlength: 30 });
    const newPayee = h("div", { class: "actions", hidden: true }, field("Their name", name), field("Their Stellar account (starts with G)", account));
    const choose = (event: Event) => {
      newPayee.hidden = (event.currentTarget as HTMLInputElement).value !== "";
      onChange();
    };
    const choices = [...PRACTICE_PAYEES, ...saved, { name: "Someone else", address: "" }].map((payee) =>
      h("label", { class: "choice" }, h("input", { type: "radio", name: "payee", value: payee.address, change: choose }), payee.name),
    );
    const element = h("fieldset", {}, h("legend", {}, "Who gets the money?"), ...choices, newPayee);
    const chosen = () => element.querySelector<HTMLInputElement>("[name=payee]:checked")?.value;
    const read = (): string => {
      const address = chosen();
      if (address === undefined) throw new InputError("Choose who gets the money.");
      if (address) return address;
      const typed = account.value.trim();
      if (!cleanName(name.value)) throw new InputError("Type a name, so you know who this is next time.");
      if (!isAccount(typed)) throw new InputError("Check the account. It starts with G and has 56 letters and numbers.");
      store.rememberPayee(typed, cleanName(name.value));
      return typed;
    };
    return { element, chosen, read };
  }

  function drawSend(wallet: Wallet, person: Contact): void {
    const id = wallet.next_id;
    const amount = textInput({ inputmode: "numeric" });
    const reason = textInput({ maxlength: 60 });
    const hint = h("p", { class: "hint", role: "status" });
    const dollars = h("p", { class: "soft" });
    const describe = () => {
      let units: bigint;
      try {
        units = toUnits(readPesos(amount));
      } catch {
        hint.textContent = dollars.textContent = "";
        hint.classList.remove("ok");
        return;
      }
      dollars.textContent = `${formatDollars(units)}. ${RATE_TEXT}`;
      const free = allowance(wallet, payee.chosen() ?? "");
      hint.classList.toggle("ok", units <= wallet.balance && units <= free.units);
      hint.textContent =
        units > wallet.balance ? `You have ${formatPesos(wallet.balance)}.`
        : units <= free.units ? "This goes out at once."
        : wallet.hold ? "This needs a call too, but one big send is already waiting. Finish or cancel that one first."
        : `You have ${formatPesos(free.units)} left ${free.period} without a call, so we keep this here until you talk to ${person.name}.`;
    };
    const payee = payeePicker(describe);
    amount.addEventListener("input", describe);

    const moneyForm = form(
      "Send",
      async () => {
        const to = payee.read();
        const units = toUnits(readPesos(amount));
        store.rememberNote(id, reason.value.trim());
        await chain.sendMoney(keys(), id, to, units);
        await refresh();
        screen = "home";
        aside = false;
        // The refreshed status decides which screen comes next: held, or sent.
        if (status!.wallet.hold?.id === id) return draw();
        show(`${formatPesos(units)} sent to ${nameOf(to)}`, card(chip("ok", "Sent"), text("No call needed.")), link("Done", draw, "main"));
      },
      payee.element,
      pesoField("How much?", amount),
      hint,
      field("What is it for? (you can skip this)", reason),
      h("details", {}, h("summary", {}, "See it in dollars"), dollars),
    );
    const { hold } = wallet;
    showStep(
      "Send money",
      () => go("home"),
      hold && warmCard(
        text(`${formatPesos(hold.amount)} to ${nameOf(hold.to)} is still waiting. Finish or cancel it before you send another big amount.`),
        actions(
          link("See what is waiting", () => { aside = false; go("home"); }),
          action("Cancel it and keep my money", () => act(chain.cancel(keys(), hold.id), "send")),
        ),
      ),
      text(`You can use ${formatPesos(wallet.balance)}.`, "soft"),
      moneyForm,
    );
  }

  function drawHistory(wallet: Wallet): void {
    const { hold } = wallet;
    const { history } = status!;
    show(
      "All payments",
      hold && warmCard(moneyRow(nameOf(hold.to), hold.amount, "wait", "Waiting, not sent yet", [store.load("notes")?.[hold.id]])),
      history.length > 0 && h("div", { class: "rows" }, ...[...history].reverse().map(paymentRow)),
      !hold && !history.length && card(text("No payments yet. You’ll see them here.")),
      history.length >= 50 && text("You see the last 50 payments.", "soft"),
      tabs(),
    );
  }

  function drawRegulars(wallet: Wallet, person: Contact): void {
    const row = ({ to, limit, spent, wanted, ready_at }: Regular) => {
      const isAsking = wanted > 0n && ready_at === 0n;
      const free = limit > spent ? limit - spent : 0n;
      return card(
        h("div", { class: "row" },
          avatar(nameOf(to)),
          h("div", { class: "who" }, h("strong", {}, nameOf(to)), limit > 0n ? chip("ok", "No call needed") : chip("wait", isAsking ? "Waiting for a yes" : "Starts soon"))),
        limit > 0n && meter(free, limit),
        limit > 0n && text(`${formatPesos(free)} of ${formatPesos(limit)} left this month`),
        isAsking && text(`${person.name} still has to say yes to ${formatPesos(wanted)} each month.`),
        ready_at > 0n && text(`${person.name} said yes. ${formatPesos(wanted)} each month starts ${formatReady(ready_at)}.`),
        isAsking && messageButton(person, `can you say yes to ${formatPesos(wanted)} each month for ${nameOf(to)}? Open Calluf:`),
        actions(action(`Remove ${nameOf(to)}`, () => act(chain.removeRegular(keys(), to), "regulars"), { quiet: true })),
      );
    };
    show(
      "Regular payments",
      text(`For bills like rent. ${person.name} says yes once, and then you pay without a call, up to a limit each month.`),
      ...wallet.regulars.map(row),
      link(wallet.regulars.length ? "Add or change one" : "Add a regular payment", () => go("regular"), "main"),
      tabs(),
    );
  }

  function drawAskRegular(person: Contact): void {
    const limit = textInput({ inputmode: "numeric" });
    const payee = payeePicker(() => {});
    showStep(
      "Add a regular payment",
      () => go("regulars"),
      form(
        `Ask ${person.name}`,
        async () => {
          const to = payee.read();
          await act(chain.askRegular(keys(), to, toUnits(readPesos(limit))), "regulars");
        },
        payee.element,
        pesoField("Most you pay them in one month", limit),
        text(`It starts ${formatWait(Number(status!.delay))} after ${person.name} says yes. A lower limit starts at once.`, "soft"),
      ),
    );
  }

  function drawHeld(hold: Hold, person: Contact): void {
    const canDecide = status!.now >= hold.ready_at;
    const key = `parent:${hold.id}`;
    const cancel = (main: boolean) => action("Cancel and keep my money", () => act(chain.cancel(keys(), hold.id)), { main });
    const callPerson = call(person.name, person.phone, () => {
      if (!store.hasCalled(key)) store.markCalled(key);
      setTimeout(draw);
    });
    const message = messageButton(person, `I want to send ${formatPesos(hold.amount)} to ${nameOf(hold.to)}. Can you call me? Then open Calluf:`);
    show(
      canDecide ? "You can decide now" : `Let’s call ${person.name} first`,
      warmCard(big(formatPesos(hold.amount)), text(`to ${nameOf(hold.to)}`), chip("wait", "Not sent yet. Your money is safe.")),
      canDecide
        ? text("If someone is rushing you, cancel.")
        : text(store.hasCalled(key)
            ? `${person.name} hasn’t answered yet. Your money is still here.`
            : `It’s ${formatClock(new Date(), person.zone)} for ${person.name}. Ask ${person.name} to open Calluf.`),
      !canDecide && text("Is someone telling you to hurry or keep this secret? Stop and call.", "soft"),
      !canDecide && text(`No answer? You can decide by yourself from ${formatReady(hold.ready_at)}.`, "soft"),
      canDecide
        ? actions(cancel(true), action("Send it now", () => act(chain.release(keys(), hold.id))), call(person.name, person.phone, undefined, false))
        : actions(callPerson, message, cancel(false)),
      link("Use my other money", () => { aside = true; draw(); }, "quiet"),
    );
  }

  function drawResult({ id, to, amount, outcome }: Payment, person: Contact): void {
    const wasSent = outcome === Outcome.Approved || outcome === Outcome.Released;
    show(
      wasSent ? `${formatPesos(amount)} sent to ${nameOf(to)}` : `Not sent to ${nameOf(to)}`,
      card(
        chip(wasSent ? "ok" : "no", wasSent ? "Sent" : "Not sent"),
        !wasSent && text(`${formatPesos(amount)} is back in your balance.`),
        outcome === Outcome.Approved && text(`${person.name} said yes.`),
        outcome === Outcome.Rejected && text(`${person.name} said no.`),
        outcome === Outcome.Released && text("You decided to send it."),
      ),
      link("OK", () => {
        store.save("parent", { ...record(), seenResult: id });
        draw();
      }, "main"),
    );
  }

  function drawRules(wallet: Wallet, person: Contact): void {
    const wait = formatWait(Number(status!.delay));
    const isOff = wallet.limit === OFF;
    const limit = textInput({ inputmode: "numeric", value: isOff ? DEFAULT_LIMIT.toLocaleString("en-US") : "" });
    show(
      "My rules",
      card(
        text(isOff ? "Calluf is off. Big sends go out at once." : `You can send ${formatPesos(wallet.limit)} in 24 hours without a call.`),
        text(`Your person is ${person.name}.`),
      ),
      wallet.change && drawChangeNotice(wallet, person),
      form(
        isOff ? "Turn Calluf on" : "Change my limit",
        () => {
          const units = toUnits(readPesos(limit, 100));
          return act(chain.changeLimit(keys(), units), "rules");
        },
        pesoField(isOff ? "Limit in 24 hours" : "New limit in 24 hours", limit),
        text(isOff ? "This starts at once." : `A lower limit starts at once. A higher limit waits ${wait}.`, "soft"),
      ),
      h("div", { class: "actions" },
        link("Change my person", () => go("person")),
        !isOff && link("Turn off Calluf", () => go("off"), "quiet")),
      tabs(),
    );
  }

  function drawTurnOff(person: Contact): void {
    const wait = formatWait(Number(status!.delay));
    show(
      "Turn off Calluf?",
      warmCard(text("Did someone ask you to do this? Stop and call."), text(`If you turn it off, big sends go out without a call. This waits ${wait}, and ${person.name} can see it.`)),
      actions(
        call(person.name, person.phone),
        action(`Turn off in ${wait}`, () => act(chain.changeLimit(keys(), OFF))),
        link("Keep it on", () => go("home")),
      ),
    );
  }

  function drawPersonHelp(person: Contact): void {
    showStep(
      "Change my person",
      () => go("rules"),
      list([
        "Ask the new person to open Calluf and choose “Invite my parent”.",
        "Open the link they send you on this phone.",
        `The change waits ${formatWait(Number(status!.delay))}. Until then, ${person.name} stays your person.`,
      ]),
    );
  }

  function drawReplace({ trusted, from }: Invite): void {
    const person = contact(status!.wallet.trusted);
    show(
      `Change to ${from.name}?`,
      text(`${from.name} would decide with you instead of ${person.name}. This waits ${formatWait(Number(status!.delay))}, and ${person.name} can see it.`),
      warmCard(text("Did someone you don’t know send this link? Stop and call.")),
      actions(
        call(person.name, person.phone),
        action(`Change to ${from.name}`, async () => {
          store.rememberContact(trusted, from);
          await chain.changeTrusted(keys(), trusted);
          location.replace("#parent");
        }),
        link(`Keep ${person.name}`, () => location.replace("#parent")),
      ),
    );
  }

  return {
    name: "parent",
    async load() {
      if (!store.load("parent")) return null;
      const owner = keys().publicKey();
      const [current, history] = await Promise.all([chain.getStatus(owner), chain.getHistory(owner)]);
      return current && { ...current, history };
    },
    isLive: () => LIVE_SCREENS.includes(screen) && !(invite && status),
    key: () => [status?.wallet.hold && status.now >= status.wallet.hold.ready_at],
    update: (next) => { status = next; },
    draw,
  };
}
