import assert from "node:assert/strict";
import { test } from "node:test";
import { OFF, PRACTICE_PAYEES, cleanPhone, decodeInvite, decodeLabel, encodeInvite, encodeLabel, formatDay, formatPesos, formatReady, formatWait, isAccount, isNight, parsePesos, payeeName, toUnits } from "../src/rules.ts";

const TRUSTED = PRACTICE_PAYEES[0].address;
const INVITE = { trusted: TRUSTED, from: { name: "Dina", phone: "+14155550123", zone: "America/Los_Angeles" }, parentName: "Ma" };

test("whole pesos convert exactly, so split amounts add up to the same total", () => {
  assert.equal(toUnits(2_000) + toUnits(3_000), toUnits(5_000));
  assert.equal(formatPesos(toUnits(15_000)), "₱15,000");
});

test("amounts accept what people type and refuse the rest", () => {
  assert.equal(parsePesos(" ₱5,000 "), 5_000);
  for (const bad of ["", "0", "-5", "1.5", "abc", "100001", "1e5"]) assert.equal(parsePesos(bad), null, bad);
  assert.equal(parsePesos("99", 100), null);
});

test("an invite survives the trip through a link", () => {
  assert.deepEqual(decodeInvite(`#${encodeInvite(INVITE)}`), INVITE);
});

test("a broken or crafted invite is refused", () => {
  assert.equal(decodeInvite("#invite=abc"), null);
  assert.equal(decodeInvite(`#${encodeInvite({ ...INVITE, trusted: TRUSTED.slice(0, 40) })}`), null);
  assert.equal(decodeInvite(`#${encodeInvite({ ...INVITE, from: { ...INVITE.from, phone: "javascript:alert(1)" } })}`), null);
  assert.equal(decodeInvite(`#${encodeInvite({ ...INVITE, from: { ...INVITE.from, zone: "Mars/Base" } })}`), null);
});

test("phone numbers keep only what a dialer needs", () => {
  assert.equal(cleanPhone("+63 917-123 (4567)"), "+639171234567");
  assert.equal(cleanPhone("12"), null);
});

test("waits and days read naturally", () => {
  assert.equal(formatWait(86_400), "24 hours");
  assert.equal(formatWait(120), "2 minutes");
  const now = new Date(2026, 11, 29, 10, 0);
  const ready = BigInt(new Date(2026, 11, 29, 9, 5, 1).getTime() / 1000);
  assert.equal(formatReady(ready, now), "today, 9:06 AM");
  assert.equal(formatDay(new Date(2026, 11, 29, 9, 5), now), "today, 9:05 AM");
  assert.equal(formatDay(new Date(2026, 11, 28, 23, 0), now), "yesterday, 11:00 PM");
  assert.equal(formatDay(new Date(2026, 11, 30, 9, 0), now), "tomorrow, 9:00 AM");
});

test("practice accounts are valid and named", () => {
  assert.ok(PRACTICE_PAYEES.every(({ address }) => isAccount(address)));
  assert.equal(payeeName(TRUSTED), "Nena’s store");
  const other = "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H";
  assert.equal(payeeName(other), "account GBRP…OX2H");
  assert.equal(payeeName(other, { [other]: "Aling Rosa", [TRUSTED]: "Not Nena" }), "Aling Rosa");
  assert.equal(payeeName(TRUSTED, { [TRUSTED]: "Not Nena" }), "Nena’s store");
  assert.equal(OFF, 170141183460469231731687303715884105727n);
});

test("the parent's name for an account survives the message link, and a broken one is refused", () => {
  const label = { address: TRUSTED, name: "Dr Reyes & Sons clinic" };
  assert.deepEqual(decodeLabel(`#${encodeLabel(label)}`), label);
  assert.equal(decodeLabel("#child"), null);
  assert.equal(decodeLabel(`#child&to=${TRUSTED}`), null);
  assert.equal(decodeLabel("#child&to=GABC&as=Clinic"), null);
});

test("night follows the clock where the child lives", () => {
  const noonInManila = new Date("2026-12-29T04:00:00Z");
  assert.equal(isNight(noonInManila, "Asia/Manila"), false);
  assert.equal(isNight(noonInManila, "America/New_York"), true);
  assert.equal(isNight(new Date("2026-12-29T16:00:00Z"), "Asia/Manila"), true);
});
