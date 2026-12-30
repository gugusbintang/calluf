// The parent's screens: use small amounts freely, call before a big one.
import { Keypair } from "@stellar/stellar-sdk";
import * as chain from "./chain.ts";
import { Outcome, type Hold, type Payment, type Regular, type Status, type Wallet } from "./chain.ts";
import {
  DEFAULT_LIMIT, OFF, PRACTICE_PAYEES, RATE_TEXT, type Contact, type Invite,
  cleanName, encodeLabel, formatClock, formatDay, formatDollars, formatPesos, formatReady, formatWait, greeting, isAccount, isNight, payeeName, reference, toUnits,
} from "./rules.ts";
import * as store from "./store.ts";
import {
  InputError, action, actions, alarm, amountText, avatar, big, call, facts, field, form, h, icon, link, list, meter, notice, pair, panel, pesoField, readPesos, receipt, row, rows,
  section, shareButton, show, showHero, showStep, state, steps, text, textInput, type IconName, type Tone,
} from "./ui.ts";
import { PROTECTION_LIMITS, type Page } from "./page.ts";

type Screen = "home" | "who" | "payee" | "amount" | "review" | "receipt" | "history" | "bills" | "bill" | "rules" | "off" | "person";
type Family = Status & { history: Payment[] };
/** A send in the making. `id` is fixed from the start, so a second try can never pay twice. */
type Draft = { id: number; to: string; pesos: string; note: string };

/** Screens without a form or a decision, so a refresh may redraw them. */
const LIVE_SCREENS: Screen[] = ["home", "history", "bills"];

const TABS: [Screen, IconName, string][] = [
  ["home", "home", "Home"],
  ["history", "history", "History"],
  ["bills", "bills", "Bills"],
  ["rules", "rules", "Rules"],
];

const REASONS = ["Food", "Rent", "Power", "School", "Medicine"];

/** Short words for the list, then who decided. Empty when nobody had to. */
const ENDINGS: Record<number, [Tone, string, (person: string) => string]> = {
  [Outcome.Sent]: ["ok", "Sent", () => ""],
  [Outcome.Regular]: ["ok", "Bill paid", () => ""],
  [Outcome.Approved]: ["ok", "Sent after a yes", (person) => person],
  [Outcome.Released]: ["ok", "Sent, you decided", () => "You, after the wait"],
  [Outcome.Rejected]: ["no", "Not sent", (person) => person],
  [Outcome.Cancelled]: ["no", "You cancelled", () => "You"],
};
const isSent = (outcome: number) => ENDINGS[outcome][0] === "ok";

export function parentPage(refresh: () => Promise<void>, invite: Invite | null): Page<Family> {
  let screen: Screen = "home";
  let status: Family | null = null;
  let draft: Draft = { id: 0, to: "", pesos: "", note: "" };
  /** The person picker serves both a send and a new bill. */
  let forBill = false;
  let opened: Payment | null = null;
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

  const noteOf = (id: number) => store.load("notes")?.[id];
  const dayOf = (seconds: bigint) => formatDay(new Date(Number(seconds) * 1000));
  /** Lists show the day. The receipt has the time. */
  const dateOnly = (seconds: bigint) => dayOf(seconds).split(",")[0];
  const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);
  const paymentRow = (payment: Payment) => {
    const { id, to, amount, at, outcome } = payment;
    const [tone, label] = ENDINGS[outcome];
    return row(nameOf(to), [h("span", { class: "soft" }, [noteOf(id), capital(dateOnly(at))].filter(Boolean).join(" · ")), state(tone, label)], amountText(amount), () => {
      opened = payment;
      go("receipt");
    });
  };

  const tabs = () =>
    h("nav", { "aria-label": "Main" },
      ...TABS.map(([target, name, label]) =>
        h("button", { type: "button", "aria-current": target === screen && "page", click: () => go(target) }, icon(name), label)));

  /** The link carries the name this phone uses, so the child does not see only an account number. */
  const messageButton = (person: Contact, message: string, to: string) => {
    const name = store.load("payees")?.[to];
    return shareButton(`Message ${person.name}`, person.name, `Hi ${person.name}, ${message} Open Calluf:`, `${location.origin}/#${name ? encodeLabel({ address: to, name }) : "child"}`);
  };

  const markSeen = (id: number) => store.save("parent", { ...record(), seenResult: id });

  function startSend(to = ""): void {
    if (status!.wallet.resolved) markSeen(status!.wallet.resolved.id);
    draft = { id: status!.wallet.next_id, to, pesos: "", note: "" };
    forBill = false;
    go(to ? "amount" : "who");
  }

  function seeWaiting(): void {
    aside = false;
    go("home");
  }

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
    if (screen === "who") return drawWho(wallet, person);
    if (screen === "payee") return drawNewPayee();
    if (screen === "amount") return drawAmount(wallet, person);
    if (screen === "review") return drawReview(wallet, person);
    if (screen === "receipt" && opened) return drawReceipt(opened, person);
    if (screen === "history") return drawHistory(wallet);
    if (screen === "bills") return drawBills(wallet, person);
    if (screen === "bill") return drawAskBill(person);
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
      panel(list([
        "Small sends go out at once.",
        `Big sends wait until you talk to ${from.name}.`,
        `${from.name} can never take your money.`,
      ])),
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
      h("details", {}, h("summary", {}, "What Calluf cannot do"), list(PROTECTION_LIMITS)),
    );
  }

  function drawWaiting(person: Contact): void {
    show(
      `Waiting for ${person.name}`,
      text(`Ask ${person.name} to open Calluf and say yes. This page changes by itself.`),
      panel(facts(["Your person", person.name], ["Without a call", formatPesos(status!.wallet.limit), "in 24 hours"])),
    );
  }

  function drawHome(wallet: Wallet, person: Contact): void {
    const isEmpty = wallet.balance === 0n && !wallet.hold;
    const isOff = wallet.limit === OFF;
    const { received, hold } = wallet;
    const bills = wallet.regulars.filter((bill) => bill.limit > 0n || isStopped(bill));
    const latest = [
      ...status!.history.map((payment) => ({ at: payment.at, row: () => paymentRow(payment) })),
      ...(received
        ? [{ at: received.at, row: () => row(contact(received.from).name, [h("span", { class: "soft" }, capital(dateOnly(received.at))), state("ok", "Money in")], amountText(received.amount, "+")) }]
        : []),
    ].sort((a, b) => Number(b.at - a.at)).slice(0, 3);
    const now = new Date();
    showHero(
      `${greeting(now.getHours())}, ${record().name}`,
      [
        big(formatPesos(wallet.balance)),
        text(isEmpty ? `No money here yet. You can still call ${person.name} about any message.` : "Ready to use"),
        !isOff && !isEmpty && meter(left(wallet), wallet.limit),
        !isEmpty && text(isOff ? "Calluf is off. Big sends go out at once." : `${formatPesos(left(wallet))} left today without a call`),
        pair(!isEmpty && link("Send money", () => startSend()), call(person.name, person.phone, undefined, false)),
      ],
      hold && notice(
        row(nameOf(hold.to), [state("wait", "Not sent yet")], amountText(hold.amount)),
        link("See what is waiting", seeWaiting),
      ),
      wallet.change && drawChangeNotice(wallet, person),
      text(`It’s ${formatClock(now, person.zone)} for ${person.name}.${isNight(now, person.zone) ? ` ${person.name} may be asleep, but you can still call.` : ""}`, "soft"),
      bills.length > 0 && section("Pay a bill", rows(...bills.map((bill) => isStopped(bill)
        ? row(nameOf(bill.to), [state("no", `Stopped by ${person.name}`)], null, () => go("bills"))
        : row(nameOf(bill.to), [h("span", { class: "soft" }, `${formatPesos(allowance(wallet, bill.to).units)} left this month`)], null, () => startSend(bill.to))))),
      latest.length > 0 && section("Latest", rows(...latest.map((each) => each.row()))),
      tabs(),
    );
  }

  /** The child took back the yes for this bill. */
  const isStopped = ({ limit, wanted }: Regular) => limit === 0n && wanted === 0n;

  function changeText({ change }: Wallet, person: Contact): string {
    const { rule, ready_at, accepted } = change!;
    if (rule[0] === "Trusted") {
      const next = contact(rule[1]).name;
      return accepted ? `${next} takes over from ${person.name} ${formatReady(ready_at)}.` : `${next} still has to say yes. The earliest start is ${formatReady(ready_at)}.`;
    }
    return rule[1] === OFF ? `Calluf turns off ${formatReady(ready_at)}.` : `Your limit goes up to ${formatPesos(rule[1])} ${formatReady(ready_at)}.`;
  }

  const drawChangeNotice = (wallet: Wallet, person: Contact) =>
    notice(
      text(changeText(wallet, person)),
      text(`${person.name} can see this in Calluf.`),
      actions(action("Keep things as they are", () => act(chain.cancelChange(keys())))),
    );

  /** Step 1. People this parent already pays come first. */
  function drawWho(wallet: Wallet, person: Contact): void {
    const { hold } = wallet;
    const known = [...PRACTICE_PAYEES.map(({ address }) => address), ...Object.keys(store.load("payees") ?? {})];
    const isBill = (to: string) => wallet.regulars.some((regular) => regular.to === to && regular.limit > 0n);
    known.sort((a, b) => Number(isBill(b)) - Number(isBill(a)));
    showStep(
      forBill ? "Who is the bill for?" : "Who gets the money?",
      () => go(forBill ? "bills" : "home"),
      !forBill && hold && notice(
        text(`${formatPesos(hold.amount)} to ${nameOf(hold.to)} is still waiting. Finish or cancel it before you send another big amount.`),
        actions(
          link("See what is waiting", seeWaiting),
          action("Cancel it and keep my money", () => act(chain.cancel(keys(), hold.id), "who")),
        ),
      ),
      rows(...known.map((to) =>
        row(nameOf(to), [!forBill && isBill(to) && h("span", { class: "soft" }, `Bill, ${formatPesos(allowance(wallet, to).units)} left this month`)], null, () => pick(to)))),
      link("Someone new", () => go("payee")),
      text(`Did a message or a caller give you this account? Ask ${person.name} first.`, "soft"),
    );
  }

  function pick(to: string): void {
    draft.to = to;
    go(forBill ? "bill" : "amount");
  }

  function drawNewPayee(): void {
    const name = textInput({ maxlength: 30 });
    const account = textInput({ spellcheck: "false", autocapitalize: "characters" });
    showStep(
      "Add someone new",
      () => go("who"),
      form(
        "Continue",
        async () => {
          const typed = account.value.trim();
          if (!cleanName(name.value)) throw new InputError("Type a name, so you know who this is next time.");
          if (!isAccount(typed)) throw new InputError("Check the account. It starts with G and has 56 letters and numbers.");
          store.rememberPayee(typed, cleanName(name.value));
          pick(typed);
        },
        field("Their name", name),
        field("Their account (starts with G)", account),
        text("Ask them to send you the account, then copy and paste it here. You only do this once.", "soft"),
      ),
    );
  }

  /** Step 2. */
  function drawAmount(wallet: Wallet, person: Contact): void {
    const amount = textInput({ inputmode: "numeric", value: draft.pesos });
    const reason = textInput({ maxlength: 60, value: draft.note });
    const free = allowance(wallet, draft.to);
    const hint = h("p", { class: "hint", role: "status" });
    const describe = () => {
      let units: bigint;
      try {
        units = toUnits(readPesos(amount));
      } catch {
        hint.textContent = "";
        return;
      }
      const isFine = units <= wallet.balance && units <= free.units;
      hint.classList.toggle("ok", isFine);
      hint.textContent =
        units > wallet.balance ? `You have ${formatPesos(wallet.balance)}.`
        : isFine ? "This goes out at once."
        : wallet.hold ? "One big send is already waiting. Finish or cancel that one first."
        : `This is a big one, so you talk to ${person.name} first.`;
    };
    amount.addEventListener("input", describe);
    describe();
    showStep(
      `Send to ${nameOf(draft.to)}`,
      () => go("who"),
      form(
        "Continue",
        async () => {
          const units = toUnits(readPesos(amount));
          if (units > wallet.balance) throw new InputError(`You have ${formatPesos(wallet.balance)}. Type a smaller amount.`);
          if (units > free.units && wallet.hold) throw new InputError("One big send is already waiting. Finish or cancel that one first.");
          draft = { ...draft, pesos: amount.value, note: reason.value.trim() };
          go("review");
        },
        pesoField("How much?", amount),
        hint,
        panel(facts(["You have", formatPesos(wallet.balance)], wallet.limit !== OFF && ["Without a call", formatPesos(free.units), `left ${free.period}`])),
        h("div", { class: "actions" },
          field("What is it for? (you can skip this)", reason),
          h("div", { class: "choices" }, ...REASONS.map((each) => link(each, () => { reason.value = each; })))),
      ),
    );
  }

  /** Step 3. Nothing has left yet, so this is the moment to look again. */
  function drawReview(wallet: Wallet, person: Contact): void {
    const { id, to, note } = draft;
    const units = toUnits(readPesos(textInput({ value: draft.pesos })));
    const isFree = units <= allowance(wallet, to).units;
    const isNew = !status!.history.some((payment) => payment.to === to && isSent(payment.outcome));
    showStep(
      "Check before you send",
      () => go("amount"),
      panel(
        big(formatPesos(units)),
        facts(
          ["To", nameOf(to), isNew ? "You have not paid them here before" : null],
          note ? ["For", note] : null,
          ["In dollars", formatDollars(units), RATE_TEXT],
          ["When", isFree ? "Now" : `After you talk to ${person.name}`],
        ),
      ),
      !isFree && alarm(
        h("strong", {}, "Is someone telling you to hurry, or to keep this secret?"),
        text(`That is how scammers work. Stop and call ${person.name}.`),
      ),
      actions(
        action(isFree ? `Send ${formatPesos(units)}` : `Hold it and call ${person.name}`, async () => {
          store.rememberNote(id, note);
          await chain.sendMoney(keys(), id, to, units);
          await refresh();
          aside = false;
          // The refreshed status decides which screen comes next: held, or sent.
          if (status!.wallet.hold?.id === id) return go("home");
          opened = status!.history.find((payment) => payment.id === id) ?? { id, to, amount: units, at: status!.now, outcome: Outcome.Sent };
          go("receipt");
        }, { main: true }),
        link("Don’t send", () => go("home"), "quiet"),
      ),
    );
  }

  function drawReceipt({ id, to, amount, at, outcome }: Payment, person: Contact, onDone = () => go("home")): void {
    const [tone, , decided] = ENDINGS[outcome];
    const done = isSent(outcome);
    show(
      done ? `${formatPesos(amount)} sent to ${nameOf(to)}` : `Not sent to ${nameOf(to)}`,
      receipt(tone, done ? "Sent" : "Not sent", amount,
        ["To", nameOf(to)],
        noteOf(id) ? ["For", noteOf(id)!] : null,
        ["Date", capital(dayOf(at))],
        decided(person.name) ? ["Decided by", decided(person.name)] : ["Call", "Not needed"],
        ["Reference", reference(id)]),
      !done && text(`${formatPesos(amount)} is back in your balance.`),
      link("Done", onDone, "main"),
      done && shareButton("Share this receipt", nameOf(to), `Calluf receipt ${reference(id)} (practice money): ${formatPesos(amount)} sent to ${nameOf(to)}, ${dayOf(at)}.`),
      done && link("Send to them again", () => { startSend(to); }, "quiet"),
    );
  }

  function drawHistory(wallet: Wallet): void {
    const { hold } = wallet;
    const { history } = status!;
    show(
      "History",
      hold && notice(row(nameOf(hold.to), [noteOf(hold.id), state("wait", "Not sent yet")], amountText(hold.amount)), link("See what is waiting", seeWaiting)),
      history.length > 0 && rows(...[...history].reverse().map(paymentRow)),
      !hold && !history.length && panel(text("No payments yet. You’ll see them here.")),
      history.length >= 50 && text("You see the last 50 payments.", "soft"),
      tabs(),
    );
  }

  function drawBills(wallet: Wallet, person: Contact): void {
    const drawBill = (bill: Regular) => {
      const { to, limit, spent, wanted, ready_at } = bill;
      if (isStopped(bill)) {
        return panel(
          row(nameOf(to), [state("no", `Stopped by ${person.name}`)]),
          text(`You can still pay them. A big amount needs a call to ${person.name} again.`),
          call(person.name, person.phone, undefined, false),
          actions(action(`Remove ${nameOf(to)}`, () => act(chain.removeRegular(keys(), to), "bills"), { quiet: true })),
        );
      }
      const isAsking = wanted > 0n && ready_at === 0n;
      const free = limit > spent ? limit - spent : 0n;
      return panel(
        row(nameOf(to), [limit > 0n ? state("ok", "No call needed") : state("wait", isAsking ? `Waiting for ${person.name}` : "Starts soon")]),
        limit > 0n && meter(free, limit),
        limit > 0n && text(`${formatPesos(free)} of ${formatPesos(limit)} left this month`),
        isAsking && text(`${person.name} still has to say yes to ${formatPesos(wanted)} each month.`),
        ready_at > 0n && text(`${person.name} said yes. ${formatPesos(wanted)} each month starts ${formatReady(ready_at)}.`),
        free > 0n && link("Pay now", () => startSend(to), "main"),
        limit > 0n && free === 0n && text(`Paying more this month needs a call to ${person.name}.`, "soft"),
        isAsking && call(person.name, person.phone),
        isAsking && messageButton(person, `can you call me about ${formatPesos(wanted)} each month for ${nameOf(to)}?`, to),
        actions(action(`Remove ${nameOf(to)}`, () => act(chain.removeRegular(keys(), to), "bills"), { quiet: true })),
      );
    };
    show(
      "Bills",
      text(`For rent, school or power. You and ${person.name} agree once. Then you pay without a call, up to a limit each month.`),
      ...wallet.regulars.map(drawBill),
      link(wallet.regulars.length ? "Add or change a bill" : "Add a bill", () => { forBill = true; go("who"); }, wallet.regulars.length ? undefined : "main"),
      tabs(),
    );
  }

  function drawAskBill(person: Contact): void {
    const { to } = draft;
    const limit = textInput({ inputmode: "numeric" });
    showStep(
      `Pay ${nameOf(to)} each month`,
      () => go("who"),
      form(
        `Ask ${person.name}`,
        () => act(chain.askRegular(keys(), to, toUnits(readPesos(limit))), "bills"),
        pesoField("Most you pay them in one month", limit),
        h("div", {}, steps(0,
          [`You ask ${person.name}`, "Nothing changes yet."],
          ["You two talk", `${person.name} can only say yes after a call.`],
          ["It starts", `${formatWait(Number(status!.delay))} after the yes. A lower limit starts at once.`])),
      ),
    );
  }

  function drawHeld(hold: Hold, person: Contact): void {
    const canDecide = status!.now >= hold.ready_at;
    const key = `parent:${hold.id}`;
    const hasCalled = store.hasCalled(key);
    const cancel = (main: boolean) => action("Cancel and keep my money", () => act(chain.cancel(keys(), hold.id)), { main });
    const callPerson = call(person.name, person.phone, () => {
      if (!store.hasCalled(key)) store.markCalled(key);
      setTimeout(draw);
    });
    const now = new Date();
    show(
      canDecide ? "You can decide now" : `Let’s call ${person.name} first`,
      notice(
        state("wait", "Not sent yet. Your money is safe."),
        big(formatPesos(hold.amount)),
        facts(["To", nameOf(hold.to)], noteOf(hold.id) ? ["For", noteOf(hold.id)!] : null),
      ),
      canDecide
        ? alarm(h("strong", {}, "If someone is rushing you, cancel."), text(`${person.name} has not answered. You can still call.`))
        : panel(steps(hasCalled ? 2 : 1,
            ["You asked to send", "Your money stays here."],
            [`Call ${person.name}`, `It’s ${formatClock(now, person.zone)} there.${isNight(now, person.zone) ? ` ${person.name} may be asleep.` : ""}`],
            [`${person.name} says yes or no`, hasCalled ? `${person.name} hasn’t answered in Calluf yet.` : `Ask ${person.name} to open Calluf.`])),
      canDecide
        ? actions(cancel(true), action("Send it now", () => act(chain.release(keys(), hold.id))), call(person.name, person.phone, undefined, false))
        : actions(callPerson, messageButton(person, `I want to send ${formatPesos(hold.amount)} to ${nameOf(hold.to)}. Can you call me?`, hold.to), cancel(false)),
      !canDecide && text(`No answer? You can decide by yourself from ${formatReady(hold.ready_at)}.`, "soft"),
      link("Go to my other money", () => { aside = true; draw(); }, "quiet"),
    );
  }

  /** How a held send ended. It stays until the parent has seen it. */
  const drawResult = (payment: Payment, person: Contact) =>
    drawReceipt(payment, person, () => {
      markSeen(payment.id);
      go("home");
    });

  function drawRules(wallet: Wallet, person: Contact): void {
    const wait = formatWait(Number(status!.delay));
    const isOff = wallet.limit === OFF;
    const limit = textInput({ inputmode: "numeric", value: isOff ? DEFAULT_LIMIT.toLocaleString("en-US") : "" });
    show(
      "My rules",
      panel(facts(
        ["Without a call", isOff ? "Any amount" : formatPesos(wallet.limit), isOff ? "Calluf is off" : "in 24 hours"],
        ["Your person", person.name, person.phone],
      )),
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
      section(`What ${person.name} sees`, list([
        "Big sends, and how they ended.",
        "Bills you ask for, and changes to your rules.",
        "Calluf does not show your balance or your small sends.",
      ])),
      h("details", {}, h("summary", {}, "What Calluf cannot do"), list(PROTECTION_LIMITS)),
      tabs(),
    );
  }

  function drawTurnOff(person: Contact): void {
    const wait = formatWait(Number(status!.delay));
    showStep(
      "Turn off Calluf?",
      () => go("rules"),
      alarm(text("Did someone ask you to do this? Stop and call."), text(`If you turn it off, big sends go out without a call. This waits ${wait}, and ${person.name} can see it.`)),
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
      alarm(text("Did someone you don’t know send this link? Stop and call.")),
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
