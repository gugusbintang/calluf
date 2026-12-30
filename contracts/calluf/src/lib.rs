#![no_std]
//! Calluf keeps a parent's money. Small sends go out at once. A send that takes the 24-hour
//! total over the limit is held until a trusted person decides, or until the owner's wait is over.
//! Regular payments, such as rent, have their own monthly limit and are not held every time.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, vec, Address, Env,
    Vec,
};

/// The spending window. It starts with the first send, so two limits can pass close together
/// around the moment it restarts.
const WINDOW: u64 = 86_400;

/// This limit means that the protection is off.
const OFF: i128 = i128::MAX;

const MAX_REGULARS: u32 = 10;
const MAX_HISTORY: u32 = 50;

/// Months follow the calendar in the Philippines.
const MANILA_OFFSET: u64 = 8 * 3_600;

const DAY_IN_LEDGERS: u32 = 17_280;
const KEEP_ALIVE: u32 = 90 * DAY_IN_LEDGERS;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Hold {
    pub id: u32,
    pub to: Address,
    pub amount: i128,
    /// The owner has never paid this address before.
    pub first_time: bool,
    /// From this moment the owner can decide alone.
    pub ready_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Rule {
    /// `OFF` turns the protection off.
    Limit(i128),
    Trusted(Address),
}

/// A looser rule that is still waiting.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Change {
    pub rule: Rule,
    /// A new trusted person must also say yes.
    pub accepted: bool,
    pub ready_at: u64,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Outcome {
    Approved = 0,
    Rejected = 1,
    Released = 2,
    Cancelled = 3,
    /// Went out at once, within the daily limit.
    Sent = 4,
    /// Went out at once, within a regular payment's monthly limit.
    Regular = 5,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Payment {
    pub id: u32,
    pub to: Address,
    pub amount: i128,
    pub at: u64,
    pub outcome: Outcome,
}

/// Someone the owner pays often. Both people agreed on the monthly limit.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Regular {
    pub to: Address,
    /// Zero until the first request is approved and its wait is over.
    /// Also zero after the trusted person stopped it. Then `wanted` is zero too.
    pub limit: i128,
    pub spent: i128,
    /// The calendar month that `spent` belongs to.
    pub month: u64,
    /// A new or higher limit that is not active yet. Zero when there is none.
    pub wanted: i128,
    /// When `wanted` starts. Zero until the trusted person approves.
    pub ready_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Receipt {
    /// Kept here because the trusted person can change later.
    pub from: Address,
    pub amount: i128,
    pub at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Wallet {
    pub trusted: Address,
    /// False until the trusted person accepts.
    pub active: bool,
    /// Money the owner can use. Held money is not part of it.
    pub balance: i128,
    pub limit: i128,
    pub spent: i128,
    pub window_start: u64,
    /// Number of the next send. Repeating a send with an old number is refused.
    pub next_id: u32,
    // Each list below holds one item or none. The SDK cannot nest `Option<struct>` in a struct.
    pub hold: Vec<Hold>,
    pub change: Vec<Change>,
    /// How the last held send ended.
    pub resolved: Vec<Payment>,
    /// The last money that came in.
    pub received: Vec<Receipt>,
    pub regulars: Vec<Regular>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Status {
    pub wallet: Wallet,
    pub now: u64,
    pub delay: u64,
}

#[contracttype]
enum DataKey {
    Token,
    Delay,
    Wallet(Address),
    /// The owner that a trusted person looks after.
    OwnerOf(Address),
    Paid(Address, Address),
    History(Address),
}

/// Numbers start at 101 so they are never confused with errors from the token contract.
#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    NoWallet = 101,
    AlreadyActive = 102,
    NotActive = 103,
    TrustedTaken = 104,
    InvalidAmount = 105,
    InvalidRecipient = 106,
    NotEnoughMoney = 107,
    AlreadySent = 108,
    HoldWaiting = 109,
    NoSuchHold = 110,
    TooEarly = 111,
    NoSuchInvite = 112,
    TooManyRegulars = 113,
    NoSuchRegular = 114,
}

// The events carry no address and no amount. They only count what happened.

#[contractevent]
pub struct FamilyActivated {}

#[contractevent]
pub struct SendCompleted {}

#[contractevent]
pub struct SendHeld {}

#[contractevent]
pub struct HoldResolved {
    pub outcome: Outcome,
}

#[contractevent]
pub struct RuleChangeRequested {}

#[contract]
pub struct Calluf;

#[contractimpl]
impl Calluf {
    /// `delay` is the wait in seconds before the owner can decide alone and before looser rules apply.
    pub fn __constructor(env: Env, token: Address, delay: u64) {
        env.storage().instance().set(&DataKey::Token, &token);
        env.storage().instance().set(&DataKey::Delay, &delay);
    }

    pub fn status(env: Env, owner: Address) -> Result<Status, Error> {
        Ok(Status {
            wallet: load(&env, &owner)?,
            now: env.ledger().timestamp(),
            delay: delay(&env),
        })
    }

    /// The last payments, oldest first, with the ones that were stopped.
    pub fn history(env: Env, owner: Address) -> Vec<Payment> {
        env.storage()
            .persistent()
            .get(&DataKey::History(owner))
            .unwrap_or(vec![&env])
    }

    pub fn owner_of(env: Env, trusted: Address) -> Option<Address> {
        env.storage().persistent().get(&DataKey::OwnerOf(trusted))
    }

    /// The owner picks a person and a limit. Nothing works until that person calls `accept`.
    pub fn setup(env: Env, owner: Address, trusted: Address, limit: i128) -> Result<(), Error> {
        owner.require_auth();
        check_limit(limit)?;
        if let Ok(old) = load(&env, &owner) {
            if old.active {
                return Err(Error::AlreadyActive);
            }
            unlink(&env, &old.trusted);
        }
        link(&env, &owner, &trusted)?;
        let wallet = Wallet {
            trusted,
            active: false,
            balance: 0,
            limit,
            spent: 0,
            window_start: 0,
            next_id: 1,
            hold: vec![&env],
            change: vec![&env],
            resolved: vec![&env],
            received: vec![&env],
            regulars: vec![&env],
        };
        save(&env, &owner, &wallet);
        Ok(())
    }

    /// A trusted person says yes, either at the start or as a replacement.
    pub fn accept(env: Env, trusted: Address, owner: Address) -> Result<(), Error> {
        trusted.require_auth();
        let mut wallet = load(&env, &owner)?;
        if !wallet.active && wallet.trusted == trusted {
            wallet.active = true;
            FamilyActivated {}.publish(&env);
        } else {
            match wallet.change.first() {
                Some(change) if change.rule == Rule::Trusted(trusted) => {
                    wallet.change = vec![
                        &env,
                        Change {
                            accepted: true,
                            ..change
                        },
                    ];
                }
                _ => return Err(Error::NoSuchInvite),
            }
        }
        save(&env, &owner, &wallet);
        Ok(())
    }

    /// Only the trusted person can add money, so "Dina sent you money" is always true.
    pub fn deposit(env: Env, owner: Address, amount: i128) -> Result<(), Error> {
        let mut wallet = load_active(&env, &owner)?;
        wallet.trusted.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        wallet.balance += amount;
        wallet.received = vec![
            &env,
            Receipt {
                from: wallet.trusted.clone(),
                amount,
                at: env.ledger().timestamp(),
            },
        ];
        save(&env, &owner, &wallet);
        token(&env).transfer(&wallet.trusted, &env.current_contract_address(), &amount);
        Ok(())
    }

    /// Returns true when the money went out, false when it is held.
    pub fn send(
        env: Env,
        owner: Address,
        id: u32,
        to: Address,
        amount: i128,
    ) -> Result<bool, Error> {
        owner.require_auth();
        let mut wallet = load_active(&env, &owner)?;
        if id != wallet.next_id {
            return Err(Error::AlreadySent);
        }
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        if to == env.current_contract_address() {
            return Err(Error::InvalidRecipient);
        }
        if amount > wallet.balance {
            return Err(Error::NotEnoughMoney);
        }
        let now = env.ledger().timestamp();
        let regular = find_regular(&wallet, &to).filter(|(_, r)| r.limit > 0);
        // A regular payment only looks at its own monthly limit, unless the protection is off.
        let regular = regular.filter(|_| wallet.limit != OFF);
        let within_limit = match &regular {
            Some((_, regular)) => amount <= regular.limit - regular.spent,
            None => amount <= wallet.limit - wallet.spent,
        };
        if !within_limit && !wallet.hold.is_empty() {
            return Err(Error::HoldWaiting);
        }

        wallet.next_id += 1;
        wallet.balance -= amount;
        if within_limit {
            let outcome = if let Some((index, mut regular)) = regular {
                regular.spent += amount;
                wallet.regulars.set(index, regular);
                Outcome::Regular
            } else {
                if wallet.spent == 0 {
                    wallet.window_start = now;
                }
                wallet.spent += amount;
                Outcome::Sent
            };
            save(&env, &owner, &wallet);
            remember(&env, &owner, id, &to, amount, outcome);
            pay(&env, &owner, &to, amount);
            SendCompleted {}.publish(&env);
        } else {
            wallet.hold = vec![
                &env,
                Hold {
                    id,
                    first_time: !has_paid(&env, &owner, &to),
                    to,
                    amount,
                    ready_at: now + delay(&env),
                },
            ];
            save(&env, &owner, &wallet);
            SendHeld {}.publish(&env);
        }
        Ok(within_limit)
    }

    /// `id` ties the decision to the send the trusted person has seen.
    pub fn approve(env: Env, owner: Address, id: u32) -> Result<(), Error> {
        let wallet = load(&env, &owner)?;
        wallet.trusted.require_auth();
        resolve(&env, &owner, wallet, id, Outcome::Approved)
    }

    pub fn reject(env: Env, owner: Address, id: u32) -> Result<(), Error> {
        let wallet = load(&env, &owner)?;
        wallet.trusted.require_auth();
        resolve(&env, &owner, wallet, id, Outcome::Rejected)
    }

    /// The owner sends the held money without an answer, after the wait.
    pub fn release(env: Env, owner: Address, id: u32) -> Result<(), Error> {
        owner.require_auth();
        let wallet = load(&env, &owner)?;
        resolve(&env, &owner, wallet, id, Outcome::Released)
    }

    pub fn cancel(env: Env, owner: Address, id: u32) -> Result<(), Error> {
        owner.require_auth();
        let wallet = load(&env, &owner)?;
        resolve(&env, &owner, wallet, id, Outcome::Cancelled)
    }

    /// A lower limit applies now. A higher one waits.
    pub fn change_limit(env: Env, owner: Address, limit: i128) -> Result<(), Error> {
        owner.require_auth();
        check_limit(limit)?;
        let mut wallet = load_active(&env, &owner)?;
        if limit > wallet.limit {
            request(&env, &mut wallet, Rule::Limit(limit), true);
        } else {
            wallet.limit = limit;
            // An older request to raise the limit must not undo this later.
            if matches!(wallet.change.first(), Some(change) if matches!(change.rule, Rule::Limit(_)))
            {
                wallet.change = vec![&env];
            }
        }
        save(&env, &owner, &wallet);
        Ok(())
    }

    pub fn change_trusted(env: Env, owner: Address, trusted: Address) -> Result<(), Error> {
        owner.require_auth();
        let mut wallet = load_active(&env, &owner)?;
        link(&env, &owner, &trusted)?;
        request(&env, &mut wallet, Rule::Trusted(trusted), false);
        save(&env, &owner, &wallet);
        Ok(())
    }

    /// Asks for a regular payment, or changes its monthly limit. A lower limit applies now.
    /// A new or higher one needs the trusted person and then the wait.
    pub fn ask_regular(env: Env, owner: Address, to: Address, limit: i128) -> Result<(), Error> {
        owner.require_auth();
        let mut wallet = load_active(&env, &owner)?;
        if limit <= 0 {
            return Err(Error::InvalidAmount);
        }
        if to == env.current_contract_address() {
            return Err(Error::InvalidRecipient);
        }
        let (index, mut regular) = match find_regular(&wallet, &to) {
            Some(found) => found,
            None if wallet.regulars.len() >= MAX_REGULARS => return Err(Error::TooManyRegulars),
            None => {
                let regular = Regular {
                    to,
                    limit: 0,
                    spent: 0,
                    month: month(env.ledger().timestamp()),
                    wanted: 0,
                    ready_at: 0,
                };
                wallet.regulars.push_back(regular.clone());
                (wallet.regulars.len() - 1, regular)
            }
        };
        regular.ready_at = 0;
        if limit > regular.limit {
            regular.wanted = limit;
            RuleChangeRequested {}.publish(&env);
        } else {
            regular.wanted = 0;
            regular.limit = limit;
        }
        wallet.regulars.set(index, regular);
        save(&env, &owner, &wallet);
        Ok(())
    }

    /// `limit` ties the yes to the request the trusted person has seen.
    pub fn accept_regular(env: Env, owner: Address, to: Address, limit: i128) -> Result<(), Error> {
        let mut wallet = load_active(&env, &owner)?;
        wallet.trusted.require_auth();
        let (index, mut regular) = find_regular(&wallet, &to).ok_or(Error::NoSuchRegular)?;
        if limit <= 0 || regular.wanted != limit || regular.ready_at != 0 {
            return Err(Error::NoSuchRegular);
        }
        regular.ready_at = env.ledger().timestamp() + delay(&env);
        wallet.regulars.set(index, regular);
        save(&env, &owner, &wallet);
        Ok(())
    }

    /// The trusted person says no to a request. An older, lower limit stays.
    pub fn decline_regular(env: Env, owner: Address, to: Address) -> Result<(), Error> {
        let mut wallet = load_active(&env, &owner)?;
        wallet.trusted.require_auth();
        let (index, mut regular) = find_regular(&wallet, &to).ok_or(Error::NoSuchRegular)?;
        if regular.wanted == 0 {
            return Err(Error::NoSuchRegular);
        }
        if regular.limit == 0 {
            wallet.regulars.remove(index);
        } else {
            regular.wanted = 0;
            regular.ready_at = 0;
            wallet.regulars.set(index, regular);
        }
        save(&env, &owner, &wallet);
        Ok(())
    }

    /// The trusted person takes back a yes, at once. The entry stays, so the owner can see it.
    /// The next send to this account follows the daily limit again.
    pub fn stop_regular(env: Env, owner: Address, to: Address) -> Result<(), Error> {
        let mut wallet = load_active(&env, &owner)?;
        wallet.trusted.require_auth();
        let (index, mut regular) = find_regular(&wallet, &to).ok_or(Error::NoSuchRegular)?;
        if regular.limit == 0 {
            return Err(Error::NoSuchRegular);
        }
        regular.limit = 0;
        regular.wanted = 0;
        regular.ready_at = 0;
        wallet.regulars.set(index, regular);
        save(&env, &owner, &wallet);
        Ok(())
    }

    pub fn remove_regular(env: Env, owner: Address, to: Address) -> Result<(), Error> {
        owner.require_auth();
        let mut wallet = load_active(&env, &owner)?;
        let (index, _) = find_regular(&wallet, &to).ok_or(Error::NoSuchRegular)?;
        wallet.regulars.remove(index);
        save(&env, &owner, &wallet);
        Ok(())
    }

    pub fn cancel_change(env: Env, owner: Address) -> Result<(), Error> {
        owner.require_auth();
        let mut wallet = load_active(&env, &owner)?;
        drop_change(&env, &mut wallet);
        save(&env, &owner, &wallet);
        Ok(())
    }
}

/// Reads a wallet as it is right now: a finished window and a finished wait are already applied.
fn load(env: &Env, owner: &Address) -> Result<Wallet, Error> {
    let key = DataKey::Wallet(owner.clone());
    let mut wallet: Wallet = env
        .storage()
        .persistent()
        .get(&key)
        .ok_or(Error::NoWallet)?;
    let now = env.ledger().timestamp();
    if now >= wallet.window_start + WINDOW {
        wallet.spent = 0;
    }
    if let Some(change) = wallet.change.first() {
        if change.accepted && now >= change.ready_at {
            match change.rule {
                Rule::Limit(limit) => wallet.limit = limit,
                Rule::Trusted(trusted) => {
                    unlink(env, &wallet.trusted);
                    wallet.trusted = trusted;
                }
            }
            wallet.change = vec![env];
        }
    }
    for (index, mut regular) in (0..).zip(wallet.regulars.clone()) {
        if regular.month != month(now) {
            regular.month = month(now);
            regular.spent = 0;
        }
        if regular.ready_at > 0 && now >= regular.ready_at {
            regular.limit = regular.wanted;
            regular.wanted = 0;
            regular.ready_at = 0;
        }
        wallet.regulars.set(index, regular);
    }
    Ok(wallet)
}

fn load_active(env: &Env, owner: &Address) -> Result<Wallet, Error> {
    let wallet = load(env, owner)?;
    if wallet.active {
        Ok(wallet)
    } else {
        Err(Error::NotActive)
    }
}

fn save(env: &Env, owner: &Address, wallet: &Wallet) {
    let storage = env.storage();
    let key = DataKey::Wallet(owner.clone());
    storage.persistent().set(&key, wallet);
    storage
        .persistent()
        .extend_ttl(&key, KEEP_ALIVE / 2, KEEP_ALIVE);
    storage.instance().extend_ttl(KEEP_ALIVE / 2, KEEP_ALIVE);
}

fn resolve(
    env: &Env,
    owner: &Address,
    mut wallet: Wallet,
    id: u32,
    outcome: Outcome,
) -> Result<(), Error> {
    let hold = match wallet.hold.pop_back() {
        Some(hold) if hold.id == id => hold,
        _ => return Err(Error::NoSuchHold),
    };
    if outcome == Outcome::Released && env.ledger().timestamp() < hold.ready_at {
        return Err(Error::TooEarly);
    }
    let goes_out = matches!(outcome, Outcome::Approved | Outcome::Released);
    if !goes_out {
        wallet.balance += hold.amount;
    }
    let payment = remember(env, owner, id, &hold.to, hold.amount, outcome);
    wallet.resolved = vec![env, payment];
    save(env, owner, &wallet);
    if goes_out {
        pay(env, owner, &hold.to, hold.amount);
    }
    HoldResolved { outcome }.publish(env);
    Ok(())
}

fn remember(
    env: &Env,
    owner: &Address,
    id: u32,
    to: &Address,
    amount: i128,
    outcome: Outcome,
) -> Payment {
    let payment = Payment {
        id,
        to: to.clone(),
        amount,
        at: env.ledger().timestamp(),
        outcome,
    };
    let mut history = Calluf::history(env.clone(), owner.clone());
    if history.len() >= MAX_HISTORY {
        history.pop_front();
    }
    history.push_back(payment.clone());
    let key = DataKey::History(owner.clone());
    env.storage().persistent().set(&key, &history);
    env.storage()
        .persistent()
        .extend_ttl(&key, KEEP_ALIVE / 2, KEEP_ALIVE);
    payment
}

fn find_regular(wallet: &Wallet, to: &Address) -> Option<(u32, Regular)> {
    (0..)
        .zip(wallet.regulars.iter())
        .find(|(_, regular)| regular.to == *to)
}

/// Counts calendar months, so a bill on the first of each month always fits.
/// Based on Howard Hinnant's `civil_from_days`, where a year starts in March.
fn month(timestamp: u64) -> u64 {
    let days = (timestamp + MANILA_OFFSET) / 86_400 + 719_468;
    let (era, day) = (days / 146_097, days % 146_097);
    let year = (day - day / 1_460 + day / 36_524 - day / 146_096) / 365;
    let day_of_year = day - (365 * year + year / 4 - year / 100);
    (era * 400 + year) * 12 + (5 * day_of_year + 2) / 153
}

fn pay(env: &Env, owner: &Address, to: &Address, amount: i128) {
    let key = DataKey::Paid(owner.clone(), to.clone());
    env.storage().persistent().set(&key, &true);
    token(env).transfer(&env.current_contract_address(), to, &amount);
}

fn has_paid(env: &Env, owner: &Address, to: &Address) -> bool {
    let key = DataKey::Paid(owner.clone(), to.clone());
    env.storage().persistent().has(&key)
}

/// Replaces any request that is still waiting, and starts the wait again.
fn request(env: &Env, wallet: &mut Wallet, rule: Rule, accepted: bool) {
    drop_change(env, wallet);
    wallet.change = vec![
        env,
        Change {
            rule,
            accepted,
            ready_at: env.ledger().timestamp() + delay(env),
        },
    ];
    RuleChangeRequested {}.publish(env);
}

fn drop_change(env: &Env, wallet: &mut Wallet) {
    if let Some(Change {
        rule: Rule::Trusted(trusted),
        ..
    }) = wallet.change.pop_back()
    {
        unlink(env, &trusted);
    }
}

/// One person looks after one owner, so nobody can take over someone else's link.
fn link(env: &Env, owner: &Address, trusted: &Address) -> Result<(), Error> {
    let key = DataKey::OwnerOf(trusted.clone());
    if trusted == owner || env.storage().persistent().has(&key) {
        return Err(Error::TrustedTaken);
    }
    env.storage().persistent().set(&key, owner);
    env.storage()
        .persistent()
        .extend_ttl(&key, KEEP_ALIVE / 2, KEEP_ALIVE);
    Ok(())
}

fn unlink(env: &Env, trusted: &Address) {
    env.storage()
        .persistent()
        .remove(&DataKey::OwnerOf(trusted.clone()));
}

fn check_limit(limit: i128) -> Result<(), Error> {
    if limit < 0 {
        return Err(Error::InvalidAmount);
    }
    Ok(())
}

fn delay(env: &Env) -> u64 {
    env.storage().instance().get(&DataKey::Delay).unwrap()
}

fn token(env: &Env) -> token::TokenClient<'_> {
    let address: Address = env.storage().instance().get(&DataKey::Token).unwrap();
    token::TokenClient::new(env, &address)
}

#[cfg(test)]
mod test;
