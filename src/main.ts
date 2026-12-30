import { childPage } from "./child.ts";
import type { Page } from "./page.ts";
import { parentPage } from "./parent.ts";
import { decodeInvite, decodeLabel, formatDay, toUnits } from "./rules.ts";
import * as store from "./store.ts";
import { amountText, h, isBusy, link, list, row, rows, setOffline, show, showFront, state, text } from "./ui.ts";

const REFRESH_MS = 5_000;

function start<T>(create: (refresh: () => Promise<void>) => Page<T>): void {
  const snapshotKey = `last-${location.hash.startsWith("#child") ? "child" : "parent"}`;
  let drawn = "";
  const page = create(refresh);

  /** `now` moves on every read, so it is left out. */
  const fingerprint = (value: T | null) =>
    store.toText([value, page.key()]).replace(/"now":"\d+n"/, "");

  async function refresh(): Promise<void> {
    const value = await page.load();
    page.update(value);
    drawn = fingerprint(value);
    store.saveSnapshot(snapshotKey, value);
    setOffline(null);
  }

  async function tick(): Promise<void> {
    if (document.hidden || isBusy()) return;
    const before = drawn;
    const isFirst = !before;
    try {
      await refresh();
      if (isFirst || (drawn !== before && page.isLive() && !isBusy())) page.draw();
    } catch (error) {
      console.error(error);
      const last = store.loadSnapshot<T>(snapshotKey);
      const problem = navigator.onLine ? "Calluf can’t connect right now." : "You’re offline.";
      setOffline(`${problem} ${last ? `Last checked: ${formatDay(new Date(last.at))}` : "Nothing was sent."}`);
      if (!isFirst) return;
      page.update(last?.value ?? null);
      drawn = fingerprint(last?.value ?? null);
      page.draw();
    }
  }

  void tick();
  setInterval(tick, REFRESH_MS);
  document.addEventListener("visibilitychange", tick);
  addEventListener("online", tick);
}

function drawLanding(): void {
  showFront(
    "Talk first, before big money leaves.",
    [
      text("Calluf is a wallet for parents who get money from a child abroad. Everyday sends go out at once. A big, unusual one waits until the two of you talk."),
      h("div", { class: "actions" },
        link(store.load("child") ? "Open as the child" : "Invite my parent", () => { location.hash = "child"; }, "main"),
        store.load("parent")
          ? link("Open as the parent", () => { location.hash = "parent"; })
          : text("Are you the parent? Open the link your child sent you.", "soft")),
    ],
    h("h2", {}, "One day with Calluf"),
    rows(
      row("Nena’s store", [state("ok", "Sent at once")], amountText(toUnits(1_000))),
      row("Landlord", [state("ok", "Bill, agreed once")], amountText(toUnits(15_000))),
      row("Someone new", [state("wait", "Waits for your call")], amountText(toUnits(20_000)))),
    list([
      "Your parent spends small amounts without asking.",
      "You can say yes or no. You can never take the money.",
      "If you don’t answer in 24 hours, your parent decides.",
    ]),
  );
}

function open(): void {
  const label = location.hash.startsWith("#child&") && decodeLabel(location.hash);
  if (label) store.rememberLabel(label.address, label.name);
  // The name is saved, so it does not need to stay in the address bar.
  if (location.hash.startsWith("#child&")) history.replaceState(null, "", "#child");
  const { hash } = location;
  const hasParent = Boolean(store.load("parent"));
  const hasChild = Boolean(store.load("child"));
  if (hash.startsWith("#invite=")) {
    const invite = decodeInvite(hash);
    if (!invite) return show("This invite doesn’t work", text("Part of the link is missing. Ask for a new one."));
    return start((refresh) => parentPage(refresh, invite));
  }
  if (hash === "#parent" || (!hash && hasParent && !hasChild)) return start((refresh) => parentPage(refresh, null));
  if (hash === "#child") return start(childPage);
  if (!hash && hasChild && !hasParent) return location.replace("#child");
  drawLanding();
}

addEventListener("hashchange", () => location.reload());
if (import.meta.env.PROD && "serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js");
open();
