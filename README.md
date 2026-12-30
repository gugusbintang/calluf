# Calluf

**A family wallet that lets small sends and regular bills go out at once, and holds unusual big ones until you call.**

**Try it: [calluf.vercel.app](https://calluf.vercel.app)**

<p>
  <img src="docs/home.png" width="200" alt="Parent's home screen: 60,000 pesos to use, 5,000 pesos left today without a call" />
  <img src="docs/held.png" width="200" alt="Held send: let's call Dina first, 15,000 pesos not sent yet, your money is safe" />
  <img src="docs/decide.png" width="200" alt="Child's screen: Ma wants to send 15,000 pesos to Dr Reyes clinic, a name that comes from Ma, and approve is locked until the call" />
  <img src="docs/receipt.png" width="200" alt="Receipt: 2,000 pesos sent to Nena's store for food, with date and reference number" />
</p>

Calluf runs on Stellar testnet with practice money. Nothing in it is real money.

## The problem

Scammers make people panic, and then the victim presses "Send" themselves. A PIN, a code or a fingerprint does not help, because the person sending is the real owner.

In the Philippines, [84% of adults met a scam attempt in one year](https://www.pna.gov.ph/article/84-of-filipino-adults-encountered-scam-attempts-in-past-year), and victims lost ₱10,427 on average.

Many parents there receive money from a child who works abroad. Calluf adds one phone call before an unusual big send, at the moment when it matters most. Regular bills, such as rent, do not need a call every time.

## How it works

1. **Set it up together.** The child sends an invite link. The parent opens it and picks a limit, for example ₱5,000 in 24 hours. Nothing starts until the child says yes.
2. **Small sends go out at once.** The parent does not ask anyone.
3. **A big send waits.** When a send takes the 24-hour total over the limit, the contract holds the money. Splitting it into small parts does not help.
4. **They talk, then decide.** The child calls and presses "Approve" or "Don't send". "Don't send" puts the money back in the parent's balance.
5. **Regular bills skip the call.** The parent asks once, for example "Landlord, up to ₱15,000 each month". The child says yes, and it starts 24 hours later. Above that limit, the money waits as usual.
6. **No answer?** After 24 hours the parent can decide alone. The parent can also cancel at any time.

The rules live in a Soroban smart contract, not in the app. Even a hacked app cannot skip the wait.

| Contract function | Who can call it | Rule |
|---|---|---|
| `setup`, `accept` | Parent, then child | Both must sign before anything works |
| `deposit` | Child | Adds money for the parent |
| `send` | Parent | Goes out at once within the limit, or becomes a hold |
| `approve`, `reject` | Child | Only for the send that is on hold; the address and amount cannot change |
| `release` | Parent | Only after the wait |
| `cancel` | Parent | Any time while the send is on hold |
| `ask_regular`, `accept_regular` | Parent asks, child says yes | Starts after the wait, with its own monthly limit. A lower limit starts now |
| `decline_regular` | Child | Says no to a request, or stops it before it starts |
| `stop_regular` | Child | Takes back a yes. Works at once, and the parent sees it |
| `remove_regular` | Parent | Works at once |
| `history` | Anyone, read only | The last 50 payments and how each one ended |
| `change_limit`, `change_trusted` | Parent | Stricter rules start now, looser rules wait |

## Key features

- **The child can never take the money.** They can only say yes or no to a send that is on hold.
- **Regular payments.** The contract checks a separate limit for each calendar month, so rent does not use up the daily limit.
- **"Message Dina".** One tap opens a ready message with the amount, the person and a link to Calluf. The link carries the name the parent uses, so the child sees "Dr Reyes clinic" and not only an account number.
- **Look twice, then send.** Choose who, type how much, check everything on one screen. Each payment ends with a receipt that can be shared.
- **A clear warning.** When a big send is waiting, the parent sees it before typing a new amount, and can cancel it there.
- **All payments in one list.** Who, how much, when, what for, and how it ended, also when it was refused or cancelled.
- **Every yes needs a call.** "Approve" and the yes to a monthly bill stay locked until the call button is pressed.
- **Every yes can be taken back.** The child can stop a monthly bill at once. The next big send to that account waits for a call again.
- **The child sees what matters, not everything.** Big sends, bills and how they ended are listed, also when the parent decided alone. The app does not show the child the balance or small sends.
- **Hard to switch off in a panic.** Turning Calluf off, raising the limit or changing the trusted person waits 24 hours, and the child sees the request in the app. Lowering the limit works at once.
- **A warning about new accounts.** The child sees when the parent has never paid this account before.
- **No double sends.** Every send has a number, and the contract refuses the same number twice.
- **Made for parents.** Pesos first, short sentences, large text and buttons, and no crypto words on the main screens. Colors carry meaning: amber is waiting, red is danger or "no".
- **Works with a weak signal.** The last known balance stays visible offline, and nothing is sent by accident.
- **Private by design.** Names, phone numbers and what a payment is for stay on the phones. The invite link carries only the child's name and number, and what the child calls the parent. They are never stored on the blockchain.

## Tech stack

| Part | Tools |
|---|---|
| Web app | TypeScript, Vite, `@stellar/stellar-sdk` 17.5 |
| Smart contract | Rust, `soroban-sdk` 30.1 |
| Network | Stellar testnet, Stellar RPC, Friendbot |
| Tests | Node.js test runner, Cargo, GitHub Actions |

There is no backend and no database. Each phone talks directly to Stellar.

## Hackathon requirements

| Item | Where |
|---|---|
| Live app | [calluf.vercel.app](https://calluf.vercel.app) |
| Contract on Stellar testnet | [`CASU4TJWVBVTQIAGLR6Q7PQL4WOPQYLOMIGZKJ4NNMPF63SUTDTKPJHT`](https://stellar.expert/explorer/testnet/contract/CASU4TJWVBVTQIAGLR6Q7PQL4WOPQYLOMIGZKJ4NNMPF63SUTDTKPJHT) |
| Contract source | [`contracts/calluf/src/lib.rs`](contracts/calluf/src/lib.rs) |
| Stellar integration | [`src/chain.ts`](src/chain.ts) |

**What is different in this demo**

- **Waits take 2 minutes instead of 24 hours**, so you can see the whole flow. The wait is set when the contract is deployed. The spending limit still counts over 24 hours.
- **Test XLM plays the role of dollars**, at a fixed practice rate of $1 = ₱58.14. The contract works with any Stellar token, so a real release can use USDC.
- **Friendbot opens each account** and gives it test XLM for network fees.

**Try it alone in five minutes**

1. Open the app, choose "Invite my parent" and fill in the form.
2. Press "Trying it alone? Open as Ma". This opens the parent in a second tab. There, press "Start with" and your name.
3. Go back to the first tab, press "Yes, I'll help", and send ₱40,000.
4. In the parent's tab, send ₱2,000 to Nena's store. It goes out at once.
5. Send ₱15,000 to "Seller from a chat message". It waits.
6. In the child's tab, press "Call Ma", then "Don't send". Your computer may ask to open a phone app; just close that message. The ₱15,000 goes back to the parent.

**Run it.** You need [Node.js](https://nodejs.org) 22.18 or newer.

```bash
git clone https://github.com/gugusbintang/calluf.git
cd calluf
npm install
npm run dev
```

Open http://localhost:5173. No keys or accounts are needed.

**Test it.**

```bash
npm test                     # app rules
cd contracts && cargo test   # contract, needs Rust
```
