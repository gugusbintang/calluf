// The parent's screens: use small amounts freely, call before a big one.
import { Keypair } from "@stellar/stellar-sdk";
import * as chain from "./chain.ts";
import { Outcome, type Hold, type Status, type Wallet } from "./chain.ts";
import {
  DEFAULT_LIMIT, OFF, PRACTICE_PAYEES, RATE_TEXT, type Contact, type Invite,
  formatClock, formatDay, formatDollars, formatPesos, formatReady, formatWait, greeting, isAccount, payeeName, toUnits,
} from "./rules.ts";
import * as store from "./store.ts";
import { InputError, action, actions, big, call, card, field, form, h, link, list, readPesos, show, text, textInput, warmCard } from "./ui.ts";
import { PROTECTION_LIMITS, type Page } from "./page.ts";

type Screen = "home" | "send" | "rules" | "off" | "person";

export function parentPage(refresh: () => Promise<void>, invite: Invite | null): Page<Status> {
  let screen: Screen = "home";
  let status: Status | null = null;
  /** The parent chose to use the rest of the money while a send is held. */
  let aside = false;

  const record = () => store.load("parent")!;
  const keys = () => Keypair.fromSecret(record().secret);
  const contact = (address: string): Contact =>
    store.load("contacts")?.[address] ?? { name: "your person", phone: "", zone: "UTC" };
  const left = ({ limit, spent }: Wallet) => (limit > spent ? limit - spent : 0n);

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
    if (screen === "send") return drawSend(wallet, person);
    if (screen === "rules") return drawRules(wallet, person);
    if (screen === "off") return drawTurnOff(person);
    if (screen === "person") return drawPersonHelp(person);
    if (wallet.resolved && wallet.resolved.id > record().seenResult) return drawResult(wallet.resolved, person);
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
        field("How much can you send in 24 hours without a call? (pesos)", limit),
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
    show(
      `${greeting(new Date().getHours())}, ${record().name}`,
      isEmpty
        ? card(text(`No money here yet. You can still call ${person.name} about any message.`))
        : card(
            text("You can use", "soft"),
            big(formatPesos(wallet.balance)),
            text(wallet.limit === OFF ? "Calluf is off. Big sends go out at once." : `${formatPesos(left(wallet))} left today without a call`, "soft"),
          ),
      wallet.received && card(text(`${contact(wallet.received.from).name} sent you ${formatPesos(wallet.received.amount)}`), text(formatDay(new Date(Number(wallet.received.at) * 1000)), "soft day")),
      wallet.change && drawChangeNotice(wallet, person),
      wallet.hold &&
        warmCard(
          text(`${formatPesos(wallet.hold.amount)} is waiting. Not sent yet.`),
          link("See what is waiting", () => { aside = false; draw(); }),
        ),
      h("div", { class: "actions" },
        isEmpty ? call(person.name, person.phone) : link("Send money", () => go("send"), true),
        link("My rules", () => go("rules"))),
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

  function drawSend(wallet: Wallet, person: Contact): void {
    const id = wallet.next_id;
    const amount = textInput({ inputmode: "numeric" });
    const account = textInput({ spellcheck: "false" });
    const accountField = field("Their Stellar account (starts with G)", account);
    accountField.hidden = true;
    const hint = h("p", { class: "soft", role: "status" });
    const dollars = h("p", { class: "soft" });
    const choose = (event: Event) => { accountField.hidden = (event.currentTarget as HTMLInputElement).value !== ""; };
    const payees = [...PRACTICE_PAYEES, { name: "Someone else", address: "" }].map((payee) =>
      h("label", { class: "choice" }, h("input", { type: "radio", name: "payee", value: payee.address, change: choose }), payee.name),
    );
    const describe = () => {
      let units: bigint;
      try {
        units = toUnits(readPesos(amount));
      } catch {
        hint.textContent = dollars.textContent = "";
        return;
      }
      dollars.textContent = `${formatDollars(units)}. ${RATE_TEXT}`;
      hint.textContent =
        units > wallet.balance ? `You have ${formatPesos(wallet.balance)}.`
        : units > left(wallet) ? `You have ${formatPesos(left(wallet))} left today without a call, so we keep this here until you talk to ${person.name}.`
        : "This goes out at once.";
    };
    amount.addEventListener("input", describe);

    const moneyForm = form(
      "Send",
      async () => {
        const chosen = moneyForm.querySelector<HTMLInputElement>("[name=payee]:checked");
        if (!chosen) throw new InputError("Choose who gets the money.");
        const to = chosen.value || account.value.trim();
        if (!isAccount(to)) throw new InputError("Check the account. It starts with G and has 56 letters and numbers.");
        const units = toUnits(readPesos(amount));
        await chain.sendMoney(keys(), id, to, units);
        await refresh();
        screen = "home";
        aside = false;
        // The refreshed status decides which screen comes next: held, or sent.
        if (status!.wallet.hold?.id === id) return draw();
        show("Sent", card(big(formatPesos(units)), text(`to ${payeeName(to)}`)), link("Done", draw, true));
      },
      h("fieldset", {}, h("legend", {}, "Who gets the money?"), ...payees),
      accountField,
      field("How much? (pesos)", amount),
      hint,
      h("details", {}, h("summary", {}, "See it in dollars"), dollars),
    );
    show("Send money", text(`You can use ${formatPesos(wallet.balance)}.`, "soft"), moneyForm, link("Back", () => go("home")));
  }

  function drawHeld(hold: Hold, person: Contact): void {
    const canDecide = status!.now >= hold.ready_at;
    const key = `parent:${hold.id}`;
    const cancel = (main: boolean) => action("Cancel and keep my money", () => act(chain.cancel(keys(), hold.id)), { main });
    const callPerson = call(person.name, person.phone, () => {
      if (!store.hasCalled(key)) store.markCalled(key);
      setTimeout(draw);
    });
    show(
      canDecide ? "You can decide now" : `Let’s call ${person.name} first`,
      warmCard(big(formatPesos(hold.amount)), text(`to ${payeeName(hold.to)}`), text("Not sent yet. Your money is safe.")),
      canDecide
        ? text("If someone is rushing you, cancel.")
        : text(store.hasCalled(key)
            ? `${person.name} hasn’t answered yet. Your money is still here.`
            : `It’s ${formatClock(new Date(), person.zone)} for ${person.name}. Ask ${person.name} to open Calluf.`),
      !canDecide && text("Is someone telling you to hurry or keep this secret? Stop and call.", "soft"),
      !canDecide && text(`No answer? You can decide by yourself from ${formatReady(hold.ready_at)}.`, "soft"),
      canDecide
        ? actions(cancel(true), action("Send it now", () => act(chain.release(keys(), hold.id))), call(person.name, person.phone, undefined, false))
        : actions(callPerson, cancel(false)),
      link("Use my other money", () => { aside = true; draw(); }),
    );
  }

  function drawResult({ id, amount, outcome }: NonNullable<Wallet["resolved"]>, person: Contact): void {
    const wasSent = outcome === Outcome.Approved || outcome === Outcome.Released;
    show(
      wasSent ? "Sent" : "Not sent",
      card(
        big(formatPesos(amount)),
        text(
          outcome === Outcome.Approved ? `${person.name} said yes.`
          : outcome === Outcome.Rejected ? `is back in your balance. ${person.name} said no.`
          : outcome === Outcome.Released ? "You decided to send it."
          : "is back in your balance.",
        ),
      ),
      link("OK", () => {
        store.save("parent", { ...record(), seenResult: id });
        draw();
      }, true),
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
        field(isOff ? "Limit in 24 hours (pesos)" : "New limit in 24 hours (pesos)", limit),
        text(isOff ? "This starts at once." : `A lower limit starts at once. A higher limit waits ${wait}.`, "soft"),
      ),
      h("div", { class: "actions" },
        link("Change my person", () => go("person")),
        !isOff && link("Turn off Calluf", () => go("off")),
        link("Back", () => go("home"))),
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
    show(
      "Change my person",
      list([
        "Ask the new person to open Calluf and choose “Invite my parent”.",
        "Open the link they send you on this phone.",
        `The change waits ${formatWait(Number(status!.delay))}. Until then, ${person.name} stays your person.`,
      ]),
      link("Back", () => go("rules")),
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
    load: async () => (store.load("parent") ? chain.getStatus(keys().publicKey()) : null),
    isLive: () => screen === "home" && !(invite && status),
    key: () => [status?.wallet.hold && status.now >= status.wallet.hold.ready_at],
    update: (next) => { status = next; },
    draw,
  };
}
