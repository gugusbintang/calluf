// The trusted person's screens. They can say yes or no, but they can never use the money.
import { Keypair } from "@stellar/stellar-sdk";
import * as chain from "./chain.ts";
import { Outcome, type Hold, type Payment, type Regular, type Status, type Wallet } from "./chain.ts";
import { OFF, cleanName, encodeInvite, formatDay, formatPesos, formatReady, isPractice, payeeName, shortAccount, toUnits } from "./rules.ts";
import * as store from "./store.ts";
import {
  InputError, action, actions, alarm, amountText, call, facts, field, form, h, link, list, notice, panel, pesoField, readPesos, readPhone, receipt, row, rows,
  section, shareButton, show, showStep, state, text, textInput, type Fact, type Tone,
} from "./ui.ts";
import { PROTECTION_LIMITS, type Page } from "./page.ts";

type Family = { owner: string; status: Status; history: Payment[] };

/** Small sends stay out of this list: the parent spends them freely. */
const ENDINGS: Partial<Record<number, [Tone, string]>> = {
  [Outcome.Regular]: ["ok", "Bill paid"],
  [Outcome.Approved]: ["ok", "You said yes"],
  [Outcome.Released]: ["wait", "Sent without you"],
  [Outcome.Rejected]: ["no", "You said no"],
  [Outcome.Cancelled]: ["no", "Cancelled"],
};

export function childPage(refresh: () => Promise<void>): Page<Family> {
  let family: Family | null = null;
  let isSending = false;
  /** The bill this person is about to stop. */
  let stopping: string | null = null;

  const record = () => store.load("child")!;
  const keys = () => Keypair.fromSecret(record().secret);
  const parent = () => record().parent;
  /** The parent's own word for an account, if they shared it. */
  const labelOf = (to: string) => (isPractice(to) ? undefined : store.load("labels")?.[to]);
  const nameOf = (to: string) => labelOf(to) ?? payeeName(to);
  /** Says where the name comes from, because Calluf cannot check it. */
  function payeeFact(to: string): Fact {
    if (isPractice(to)) return ["To", payeeName(to)];
    const label = labelOf(to);
    return label
      ? ["To", label, `${parent().name} calls it this. Account ${shortAccount(to)}`]
      : ["To", `Account ${shortAccount(to)}`, `Ask ${parent().name} who this is`];
  }
  const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);
  const dayOf = (seconds: bigint) => capital(formatDay(new Date(Number(seconds) * 1000)));

  async function act(work: Promise<void>): Promise<void> {
    await work;
    await refresh();
    draw();
  }

  function draw(): void {
    if (!store.load("child")) return drawStart();
    const { name } = parent();
    if (!family) return record().joined ? drawGone() : drawShare();
    const { wallet } = family.status;
    const me = keys().publicKey();
    if (wallet.trusted === me) {
      if (!wallet.active) return drawAccept(`${name} is ready`, wallet.limit);
      if (!record().joined) store.save("child", { ...record(), joined: true });
      const bill = wallet.regulars.find(({ to, limit }) => to === stopping && limit > 0n);
      if (bill) return drawStop(bill);
      if (wallet.hold) return drawHold(wallet.hold, wallet.change);
      return isSending ? drawSend() : drawHome(wallet);
    }
    if (wallet.change?.rule[1] !== me) return drawGone();
    if (!wallet.change.accepted) return drawAccept(`${name} chose you`, wallet.limit);
    show("You said yes", panel(text(`You become ${name}’s person ${formatReady(wallet.change.ready_at)}.`)));
  }

  function drawStart(): void {
    const myName = textInput({ autocomplete: "given-name", maxlength: 30 });
    const myPhone = textInput({ type: "tel", autocomplete: "tel" });
    const parentName = textInput({ value: "Ma", maxlength: 30 });
    const parentPhone = textInput({ type: "tel" });
    const readName = (input: HTMLInputElement) => {
      const name = cleanName(input.value);
      if (!name) throw new InputError("Please fill in both names.");
      return name;
    };
    show(
      "Invite my parent",
      text("Do this together on a call. It takes a few minutes."),
      form(
        "Make the invite",
        async () => {
          const me = { name: readName(myName), phone: readPhone(myPhone), zone: Intl.DateTimeFormat().resolvedOptions().timeZone };
          const them = { name: readName(parentName), phone: readPhone(parentPhone) };
          store.save("child", { secret: store.newSecret(), me, parent: them, joined: false });
          draw();
        },
        field("Your name", myName),
        field("Your phone number", myPhone),
        field("What do you call your parent?", parentName),
        field("Your parent’s phone number", parentPhone),
        text("The numbers stay on your two phones and in the invite link.", "soft"),
      ),
      text("Did you set this up before? Open Calluf in the browser you used then.", "soft"),
    );
  }

  function drawShare(): void {
    const { name } = parent();
    const url = `${location.origin}/#${encodeInvite({ trusted: keys().publicKey(), from: record().me, parentName: name })}`;
    const box = textInput({ readonly: true, value: url, "aria-label": "Invite link", focus: () => box.select() });
    show(
      `Send this link to ${name}`,
      text(`Only send it to ${name}. When ${name} picks a limit, this page changes by itself.`),
      box,
      shareButton("Share the link", name, `${name}, open this so we can keep your money safe:`, url, "main"),
      h("a", { class: "button", href: url, target: "_blank" }, `Trying it alone? Open as ${name}`),
    );
  }

  function drawAccept(title: string, limit: bigint): void {
    const { name } = parent();
    show(
      title,
      panel(facts(["Without a call", limit === OFF ? "Any amount" : formatPesos(limit), "in 24 hours"], ["Above that", "Waits for you"])),
      list([
        `When a bigger send waits, call ${name} first. Then say yes or no.`,
        `You can’t use ${name}’s money, and Calluf does not show you ${name}’s balance or small sends.`,
      ]),
      h("details", {}, h("summary", {}, "What Calluf cannot do"), list(PROTECTION_LIMITS)),
      actions(action("Yes, I’ll help", () => act(chain.accept(keys(), family!.owner)), { main: true })),
    );
  }

  function changeText({ rule, ready_at }: NonNullable<Wallet["change"]>): string {
    const what = rule[0] === "Trusted" ? "have a new person instead of you" : rule[1] === OFF ? "turn Calluf off" : `raise the limit to ${formatPesos(rule[1])}`;
    return `${parent().name} asked to ${what}. It can start ${formatReady(ready_at)}.`;
  }

  /** Locks a yes until the call button was pressed. */
  function callFirst(key: string) {
    const { name, phone } = parent();
    const hasCalled = store.hasCalled(key);
    return {
      hasCalled,
      button: call(name, phone, () => {
        if (!store.hasCalled(key)) store.markCalled(key);
        setTimeout(draw);
      }, !hasCalled),
    };
  }

  const billKey = ({ to, wanted }: Regular) => `child:bill:${to}:${wanted}`;
  const isAsking = ({ wanted, ready_at }: Regular) => wanted > 0n && ready_at === 0n;

  /** A yes here opens the door every month, so it needs a call just like a single big send. */
  function drawBillRequest(bill: Regular) {
    const { to, limit, wanted } = bill;
    const { name } = parent();
    const { hasCalled, button } = callFirst(billKey(bill));
    return notice(
      state("wait", `${name} asks for your yes`),
      facts(payeeFact(to), ["Each month", `Up to ${formatPesos(wanted)}`, limit > 0n ? `Now ${formatPesos(limit)}` : "Without a call"]),
      text("Ask: Who gave you this account? Is this a bill you already pay?"),
      actions(
        button,
        action(hasCalled ? "Say yes" : "Say yes (after you call)", () => act(chain.acceptRegular(keys(), family!.owner, to, wanted)), { main: hasCalled, disabled: !hasCalled }),
        action("Say no", () => act(chain.declineRegular(keys(), family!.owner, to))),
      ),
    );
  }

  function drawBill({ to, limit, wanted, ready_at }: Regular) {
    const isStopped = limit === 0n && wanted === 0n;
    return h("div", {},
      row(nameOf(to), [
        limit > 0n && h("span", { class: "soft" }, `Up to ${formatPesos(limit)} each month`),
        ready_at > 0n && h("span", { class: "soft" }, `${formatPesos(wanted)} each month starts ${formatReady(ready_at)}`),
        isStopped && state("no", "Stopped by you"),
      ], limit > 0n
        ? link("Stop", () => { stopping = to; draw(); })
        : ready_at > 0n && action("Stop", () => act(chain.declineRegular(keys(), family!.owner, to)))));
  }

  /** Stopping makes the rules stricter, so it needs no call. It does need a second look. */
  function drawStop({ to, limit }: Regular): void {
    const { name } = parent();
    const close = () => { stopping = null; draw(); };
    showStep(
      `Stop paying ${nameOf(to)} without a call?`,
      close,
      panel(facts(payeeFact(to), ["Now", `Up to ${formatPesos(limit)} each month`, "Without a call"])),
      list([
        "This works at once.",
        `${name} can still pay them. A big amount waits for you again.`,
        `To start again, ${name} asks and you say yes on a call.`,
      ]),
      actions(
        action("Stop this bill", async () => {
          await chain.stopRegular(keys(), family!.owner, to);
          stopping = null;
          await refresh();
          draw();
        }, { main: true }),
        link("Keep it", close),
      ),
    );
  }

  /** The last sends that went out after the wait, and that this person has not seen yet. */
  const unseen = () => family!.history.filter(({ id, outcome }) => outcome === Outcome.Released && id > (record().seenResult ?? 0));

  function drawHome(wallet: Wallet): void {
    const { name, phone } = parent();
    const requests = wallet.regulars.filter(isAsking);
    const bills = wallet.regulars.filter((regular) => !requests.includes(regular));
    const alone = unseen();
    const isOff = wallet.limit === OFF;
    const past = [...family!.history].reverse().filter(({ outcome }) => ENDINGS[outcome]).slice(0, 8);
    show(
      requests.length ? `${name} asks you something` : wallet.change ? `${name} wants to change a rule` : alone.length ? `${name} sent a big one` : "Nothing is waiting",
      ...alone.map(({ to, amount, at }) => alarm(
        h("strong", {}, `${name} sent this after the wait, without your answer.`),
        facts(payeeFact(to), ["Amount", formatPesos(amount)], ["When", dayOf(at)]))),
      alone.length > 0 && actions(
        call(name, phone),
        link("OK, I’ve seen it", () => { store.save("child", { ...record(), seenResult: Math.max(...alone.map(({ id }) => id)) }); draw(); })),
      wallet.change && alarm(h("strong", {}, "Is this a surprise? Call now."), text(changeText(wallet.change)), call(name, phone)),
      ...requests.map(drawBillRequest),
      panel(
        state(isOff ? "no" : "ok", isOff ? "Calluf is off" : "Calluf is on"),
        facts(["Without a call", isOff ? "Any amount" : formatPesos(wallet.limit), isOff ? null : "in 24 hours"], ["Set by", name])),
      h("div", { class: "actions" },
        link(`Send money to ${name}`, () => { isSending = true; draw(); }, wallet.change || requests.length || alone.length ? undefined : "main"),
        !wallet.change && !requests.length && !alone.length && call(name, phone, undefined, false)),
      bills.length > 0 && section(`${name}’s bills`, rows(...bills.map(drawBill)), text(`You can stop a bill at any time. ${name} can see it.`, "soft")),
      section("Big sends and bills",
        past.length
          ? rows(...past.map(({ to, amount, at, outcome }) => row(nameOf(to), [h("span", { class: "soft" }, dayOf(at).split(",")[0]), state(...ENDINGS[outcome]!)], amountText(amount))))
          : panel(text("None yet.")),
        text(`${name}’s small sends are not shown here.`, "soft")),
    );
  }

  function drawSend(): void {
    const { name } = parent();
    const amount = textInput({ inputmode: "numeric" });
    const close = () => { isSending = false; draw(); };
    showStep(
      `Send money to ${name}`,
      close,
      form(
        "Send",
        async () => {
          const units = toUnits(readPesos(amount));
          await chain.deposit(keys(), family!.owner, units);
          await refresh();
          isSending = false;
          show(`${formatPesos(units)} sent to ${name}`, receipt("ok", "Sent", units, ["To", name], ["Date", "Just now"]), link("Done", draw, "main"));
        },
        pesoField("How much?", amount),
      ),
    );
  }

  /** `decide` ends the hold. The screen then says who and how much, not only "done". */
  async function decide(decision: Promise<void>, hold: Hold, isSent: boolean): Promise<void> {
    await decision;
    await refresh();
    show(
      isSent ? `${formatPesos(hold.amount)} sent to ${nameOf(hold.to)}` : `Not sent to ${nameOf(hold.to)}`,
      receipt(isSent ? "ok" : "no", isSent ? "Sent" : "Not sent", hold.amount, payeeFact(hold.to), ["Decided by", "You"]),
      !isSent && text(`The money is back in ${parent().name}’s balance.`),
      link("Done", draw, "main"),
    );
  }

  function drawHold(hold: Hold, change: Wallet["change"]): void {
    const { name } = parent();
    const { hasCalled, button } = callFirst(`child:${hold.id}`);
    show(
      `${name} wants to send ${formatPesos(hold.amount)}`,
      notice(
        state("wait", "Not sent yet"),
        facts(payeeFact(hold.to), ["Amount", formatPesos(hold.amount)], ["Paid before?", hold.first_time ? "No, never" : "Yes"]),
      ),
      section("Ask on the call", list(["Who asked for this money?", "Did they say to hurry, or to keep it secret?", "How do you know this account is theirs?"])),
      actions(
        button,
        action("Don’t send", () => decide(chain.reject(keys(), family!.owner, hold.id), hold, false)),
        action(hasCalled ? "Approve" : "Approve (after you call)", () => decide(chain.approve(keys(), family!.owner, hold.id), hold, true), { disabled: !hasCalled }),
      ),
      text(`If you don’t answer, ${name} can decide from ${formatReady(hold.ready_at)}.`, "soft"),
      change && alarm(h("strong", {}, "Is this a surprise? Talk about it on the call."), text(changeText(change))),
      ...family!.status.wallet.regulars.filter(isAsking).map(drawBillRequest),
    );
  }

  function drawGone(): void {
    show("You’re done here", text(`You are no longer ${parent().name}’s person in Calluf.`));
  }

  return {
    name: "child",
    async load() {
      if (!store.load("child")) return null;
      const owner = await chain.getOwnerOf(keys().publicKey());
      if (!owner) return null;
      const [status, history] = await Promise.all([chain.getStatus(owner), chain.getHistory(owner)]);
      return status && { owner, status, history };
    },
    isLive: () => Boolean(store.load("child")) && !isSending && !stopping,
    key: () => [],
    update(next) {
      family = next;
      if (!next) return;
      const open = next.status.wallet.regulars.filter(isAsking).map(billKey);
      store.forgetCalls((key) => key.startsWith("child:bill:") && !open.includes(key));
    },
    draw,
  };
}
