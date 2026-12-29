// The trusted person's screens. They can say yes or no, but they can never use the money.
import { Keypair } from "@stellar/stellar-sdk";
import * as chain from "./chain.ts";
import type { Hold, Regular, Status, Wallet } from "./chain.ts";
import { OFF, cleanName, encodeInvite, formatPesos, formatReady, payeeName, toUnits } from "./rules.ts";
import * as store from "./store.ts";
import { InputError, action, actions, avatar, big, call, card, chip, field, form, h, link, list, pesoField, readPesos, readPhone, shareButton, show, showStep, text, textInput, warmCard } from "./ui.ts";
import { PROTECTION_LIMITS, type Page } from "./page.ts";

type Family = { owner: string; status: Status };

export function childPage(refresh: () => Promise<void>): Page<Family> {
  let family: Family | null = null;
  let isSending = false;

  const record = () => store.load("child")!;
  const keys = () => Keypair.fromSecret(record().secret);
  const parent = () => record().parent;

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
      if (wallet.hold) return drawHold(wallet.hold, wallet.change);
      return isSending ? drawSend() : drawHome(wallet);
    }
    if (wallet.change?.rule[1] !== me) return drawGone();
    if (!wallet.change.accepted) return drawAccept(`${name} chose you`, wallet.limit);
    show("You said yes", card(text(`You become ${name}’s person ${formatReady(wallet.change.ready_at)}.`)));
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
      card(text(`${name} can send`), big(limit === OFF ? "any amount" : formatPesos(limit)), text("in 24 hours without a call.")),
      list([
        `When a bigger send waits, call ${name} first. Then say yes or no.`,
        `You can’t use ${name}’s money.`,
        ...PROTECTION_LIMITS,
      ]),
      actions(action("Yes, I’ll help", () => act(chain.accept(keys(), family!.owner)), { main: true })),
    );
  }

  function changeText({ rule, ready_at }: NonNullable<Wallet["change"]>): string {
    const what = rule[0] === "Trusted" ? "have a new person instead of you" : rule[1] === OFF ? "turn Calluf off" : `raise the limit to ${formatPesos(rule[1])}`;
    return `${parent().name} asked to ${what}. It can start ${formatReady(ready_at)}.`;
  }

  /** One card for each regular payment, with the buttons that fit its state. */
  function drawRegular({ to, limit, wanted, ready_at }: Regular) {
    const { name } = parent();
    const now = limit > 0n && text(`${payeeName(to)}: up to ${formatPesos(limit)} each month without a call.`);
    if (wanted === 0n) return card(now);
    const decline = action(ready_at > 0n ? "Stop this" : "No", () => act(chain.declineRegular(keys(), family!.owner, to)));
    if (ready_at > 0n) {
      return card(now, text(`You said yes to ${payeeName(to)}, up to ${formatPesos(wanted)} each month. It starts ${formatReady(ready_at)}.`), actions(decline));
    }
    return warmCard(
      text(`${name} asks to pay ${payeeName(to)} up to ${formatPesos(wanted)} each month without a call.`),
      now,
      text("Not sure who this is? Call first.", "soft"),
      actions(action("Yes, that’s fine", () => act(chain.acceptRegular(keys(), family!.owner, to, wanted))), decline),
    );
  }

  function drawHome(wallet: Wallet): void {
    const { name, phone } = parent();
    const needsAnswer = (regular: Regular) => regular.wanted > 0n && regular.ready_at === 0n;
    const isAsking = wallet.regulars.some(needsAnswer);
    show(
      isAsking ? `${name} asks you something` : wallet.change ? `${name} wants to change a rule` : "Nothing is waiting",
      wallet.change && warmCard(text(changeText(wallet.change)), text("Is this a surprise? Call now.")),
      ...wallet.regulars.filter(needsAnswer).map(drawRegular),
      card(chip(wallet.limit === OFF ? "no" : "ok", wallet.limit === OFF ? "Calluf is off" : "Calluf is on"), text(wallet.limit === OFF ? `Calluf is off. ${name}’s big sends go out at once.` : `${name} can send ${formatPesos(wallet.limit)} in 24 hours without a call.`)),
      ...wallet.regulars.filter((regular) => !needsAnswer(regular)).map(drawRegular),
      h("div", { class: "actions" },
        (wallet.change || isAsking) && call(name, phone),
        link(`Send money to ${name}`, () => { isSending = true; draw(); }, wallet.change || isAsking ? undefined : "main")),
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
          show("Sent", card(big(formatPesos(units)), text(`is with ${name} now.`)), link("Done", draw, "main"));
        },
        pesoField("How much?", amount),
      ),
    );
  }

  /** `decide` ends the hold. The screen then says who and how much, not only "done". */
  async function decide(decision: Promise<void>, title: string, detail: string, isSent: boolean): Promise<void> {
    await decision;
    await refresh();
    show(title, card(chip(isSent ? "ok" : "no", isSent ? "Sent" : "Not sent"), text(detail)), link("OK", draw, "main"));
  }

  function drawHold(hold: Hold, change: Wallet["change"]): void {
    const { name, phone } = parent();
    const key = `child:${hold.id}`;
    const hasCalled = store.hasCalled(key);
    show(
      `${name} wants to send ${formatPesos(hold.amount)}`,
      warmCard(
        h("div", { class: "row" },
          avatar(payeeName(hold.to)),
          h("div", { class: "who" },
            h("strong", {}, `To ${payeeName(hold.to)}`),
            text(hold.first_time ? `${name} has never paid this account before.` : `${name} has paid this account before.`))),
      ),
      text("Ask: Who asked for this? Did they say to hurry?"),
      text(`You can’t use ${name}’s money. If nobody answers, ${name} can decide from ${formatReady(hold.ready_at)}.`, "soft"),
      actions(
        call(name, phone, () => {
          if (!hasCalled) store.markCalled(key);
          setTimeout(draw);
        }),
        action("Don’t send", () =>
          decide(chain.reject(keys(), family!.owner, hold.id), `Not sent to ${payeeName(hold.to)}`, `${formatPesos(hold.amount)} is back in ${name}’s balance.`, false)),
        action(hasCalled ? "Approve" : "Approve (after you call)", () =>
          decide(chain.approve(keys(), family!.owner, hold.id), `${formatPesos(hold.amount)} sent to ${payeeName(hold.to)}`, "You said yes.", true), { disabled: !hasCalled }),
      ),
      change && warmCard(text(changeText(change)), text("Is this a surprise? Talk about it on the call.")),
      ...family!.status.wallet.regulars.filter((regular) => regular.wanted > 0n).map(drawRegular),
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
      const status = owner && (await chain.getStatus(owner));
      return status ? { owner, status } : null;
    },
    isLive: () => Boolean(store.load("child")) && !isSending,
    key: () => [],
    update: (next) => { family = next; },
    draw,
  };
}
