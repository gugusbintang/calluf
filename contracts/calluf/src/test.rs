use super::*;
use soroban_sdk::testutils::{Address as _, Ledger};
use soroban_sdk::token::{StellarAssetClient, TokenClient};

const DAY: u64 = 86_400;
const START: u64 = 1_800_000_000;
const LIMIT: i128 = 5_000;
const MONEY: i128 = 40_000;

struct Family<'a> {
    env: Env,
    calluf: CallufClient<'a>,
    token: TokenClient<'a>,
    owner: Address,
    trusted: Address,
    shop: Address,
}

/// A contract, a parent who picked a limit, and a child who has not accepted yet.
fn invited<'a>() -> Family<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(START);
    let asset = env.register_stellar_asset_contract_v2(Address::generate(&env));
    let calluf = CallufClient::new(&env, &env.register(Calluf, (asset.address(), DAY)));
    let owner = Address::generate(&env);
    let trusted = Address::generate(&env);
    StellarAssetClient::new(&env, &asset.address()).mint(&trusted, &(2 * MONEY));
    calluf.setup(&owner, &trusted, &LIMIT);
    Family {
        token: TokenClient::new(&env, &asset.address()),
        shop: Address::generate(&env),
        env,
        calluf,
        owner,
        trusted,
    }
}

fn family<'a>() -> Family<'a> {
    let f = invited();
    f.calluf.accept(&f.trusted, &f.owner);
    f.calluf.deposit(&f.owner, &MONEY);
    f
}

impl Family<'_> {
    fn wallet(&self) -> Wallet {
        self.calluf.status(&self.owner).wallet
    }

    fn send(&self, amount: i128) -> bool {
        self.calluf
            .send(&self.owner, &self.wallet().next_id, &self.shop, &amount)
    }

    fn wait(&self, seconds: u64) {
        let now = self.env.ledger().timestamp();
        self.env.ledger().set_timestamp(now + seconds);
    }

    /// Who had to sign the last call.
    fn signer(&self) -> Address {
        self.env.auths()[0].0.clone()
    }
}

#[test]
fn nothing_works_before_the_trusted_person_accepts() {
    let f = invited();
    assert!(!f.wallet().active);
    assert_eq!(
        f.calluf.try_deposit(&f.owner, &100),
        Err(Ok(Error::NotActive))
    );
    assert_eq!(
        f.calluf.try_send(&f.owner, &1, &f.shop, &100),
        Err(Ok(Error::NotActive))
    );
    let stranger = Address::generate(&f.env);
    assert_eq!(
        f.calluf.try_accept(&stranger, &f.owner),
        Err(Ok(Error::NoSuchInvite))
    );

    f.calluf.accept(&f.trusted, &f.owner);
    assert_eq!(f.signer(), f.trusted);
    assert!(f.wallet().active);
    assert_eq!(f.calluf.owner_of(&f.trusted), Some(f.owner.clone()));
}

#[test]
fn setup_can_be_redone_only_until_it_is_accepted() {
    let f = invited();
    let other = Address::generate(&f.env);
    f.calluf.setup(&f.owner, &other, &1_000);
    assert_eq!(f.calluf.owner_of(&f.trusted), None);
    f.calluf.accept(&other, &f.owner);
    assert_eq!(
        f.calluf.try_setup(&f.owner, &f.trusted, &LIMIT),
        Err(Ok(Error::AlreadyActive))
    );
}

#[test]
fn a_stranger_cannot_take_over_a_trusted_person() {
    let f = family();
    let stranger = Address::generate(&f.env);
    assert_eq!(
        f.calluf.try_setup(&stranger, &f.trusted, &LIMIT),
        Err(Ok(Error::TrustedTaken))
    );
    assert_eq!(
        f.calluf.try_setup(&stranger, &stranger, &LIMIT),
        Err(Ok(Error::TrustedTaken))
    );
    assert_eq!(f.calluf.owner_of(&f.trusted), Some(f.owner.clone()));
}

#[test]
fn sends_up_to_the_limit_go_out_at_once() {
    let f = family();
    assert!(f.send(2_000));
    assert_eq!(f.signer(), f.owner);
    assert!(f.send(3_000));
    assert_eq!(f.token.balance(&f.shop), 5_000);
    assert_eq!(f.wallet().balance, MONEY - 5_000);
    assert_eq!(f.wallet().hold.len(), 0);
}

#[test]
fn a_large_send_is_held() {
    let f = family();
    assert!(!f.send(LIMIT + 1));
    let wallet = f.wallet();
    let hold = wallet.hold.first().unwrap();
    assert_eq!(hold.amount, LIMIT + 1);
    assert_eq!(hold.ready_at, START + DAY);
    assert!(hold.first_time);
    assert_eq!(wallet.balance, MONEY - LIMIT - 1);
    assert_eq!(f.token.balance(&f.shop), 0);
}

#[test]
fn splitting_a_large_send_does_not_help() {
    let f = family();
    for _ in 0..5 {
        assert!(f.send(1_000));
    }
    assert!(!f.send(1));
    assert_eq!(f.token.balance(&f.shop), 5_000);
    assert!(!f.wallet().hold.first().unwrap().first_time);
}

#[test]
fn the_limit_is_free_again_after_24_hours() {
    let f = family();
    f.send(LIMIT);
    f.wait(DAY - 1);
    assert_eq!(f.wallet().spent, LIMIT);
    f.wait(1);
    assert_eq!(f.wallet().spent, 0);
    assert!(f.send(LIMIT));
}

#[test]
fn a_held_send_does_not_block_small_ones() {
    let f = family();
    f.send(15_000);
    assert!(f.send(1_000));
    assert_eq!(
        f.calluf.try_send(&f.owner, &3, &f.shop, &15_000),
        Err(Ok(Error::HoldWaiting))
    );
}

#[test]
fn the_same_send_never_goes_out_twice() {
    let f = family();
    f.calluf.send(&f.owner, &1, &f.shop, &1_000);
    assert_eq!(
        f.calluf.try_send(&f.owner, &1, &f.shop, &1_000),
        Err(Ok(Error::AlreadySent))
    );
    assert_eq!(f.token.balance(&f.shop), 1_000);
}

#[test]
fn bad_sends_are_refused() {
    let f = family();
    let contract = f.calluf.address.clone();
    let send = |to: &Address, amount: i128| f.calluf.try_send(&f.owner, &1, to, &amount);
    assert_eq!(send(&f.shop, 0), Err(Ok(Error::InvalidAmount)));
    assert_eq!(send(&f.shop, -5), Err(Ok(Error::InvalidAmount)));
    assert_eq!(send(&f.shop, MONEY + 1), Err(Ok(Error::NotEnoughMoney)));
    assert_eq!(send(&contract, 5), Err(Ok(Error::InvalidRecipient)));
    assert_eq!(
        f.calluf.try_deposit(&f.owner, &-1),
        Err(Ok(Error::InvalidAmount))
    );
}

#[test]
fn approving_pays_the_held_address() {
    let f = family();
    f.send(15_000);
    f.calluf.approve(&f.owner, &1);
    assert_eq!(f.signer(), f.trusted);
    assert_eq!(f.token.balance(&f.shop), 15_000);
    let wallet = f.wallet();
    assert_eq!(wallet.hold.len(), 0);
    assert_eq!(wallet.resolved.first().unwrap().outcome, Outcome::Approved);
    // The call covered this send, so the daily allowance is untouched.
    assert_eq!(wallet.spent, 0);
}

#[test]
fn rejecting_returns_the_money() {
    let f = family();
    f.send(15_000);
    f.calluf.reject(&f.owner, &1);
    assert_eq!(f.signer(), f.trusted);
    assert_eq!(f.token.balance(&f.shop), 0);
    assert_eq!(f.wallet().balance, MONEY);
    assert_eq!(
        f.wallet().resolved.first().unwrap().outcome,
        Outcome::Rejected
    );
    assert_eq!(
        f.calluf.try_approve(&f.owner, &1),
        Err(Ok(Error::NoSuchHold))
    );
}

#[test]
fn a_decision_never_applies_to_a_different_send() {
    let f = family();
    f.send(15_000);
    f.calluf.cancel(&f.owner, &1);
    f.send(20_000);
    assert_eq!(
        f.calluf.try_approve(&f.owner, &1),
        Err(Ok(Error::NoSuchHold))
    );
    assert_eq!(f.token.balance(&f.shop), 0);
}

#[test]
fn the_owner_decides_alone_only_after_the_wait() {
    let f = family();
    f.send(15_000);
    f.wait(DAY - 1);
    assert_eq!(f.calluf.try_release(&f.owner, &1), Err(Ok(Error::TooEarly)));
    f.wait(1);
    f.calluf.release(&f.owner, &1);
    assert_eq!(f.signer(), f.owner);
    assert_eq!(f.token.balance(&f.shop), 15_000);
}

#[test]
fn the_owner_can_cancel_at_any_time() {
    let f = family();
    f.send(15_000);
    f.calluf.cancel(&f.owner, &1);
    assert_eq!(f.signer(), f.owner);
    assert_eq!(f.wallet().balance, MONEY);
    f.send(15_000);
    f.wait(3 * DAY);
    f.calluf.cancel(&f.owner, &2);
    assert_eq!(f.wallet().balance, MONEY);
}

#[test]
fn a_lower_limit_applies_now_and_a_higher_one_waits() {
    let f = family();
    f.calluf.change_limit(&f.owner, &1_000);
    assert_eq!(f.signer(), f.owner);
    assert_eq!(f.wallet().limit, 1_000);

    f.calluf.change_limit(&f.owner, &9_000);
    f.wait(DAY - 1);
    assert_eq!(f.wallet().limit, 1_000);
    f.wait(1);
    assert_eq!(f.wallet().limit, 9_000);
    assert!(f.send(9_000));
}

#[test]
fn turning_off_waits_too() {
    let f = family();
    f.calluf.change_limit(&f.owner, &i128::MAX);
    assert!(!f.send(15_000));
    f.wait(DAY);
    assert!(f.send(MONEY - 15_000));
    // Turning it on again is stricter, so it applies now.
    f.calluf.change_limit(&f.owner, &LIMIT);
    assert_eq!(f.wallet().limit, LIMIT);
}

#[test]
fn a_waiting_change_can_be_stopped() {
    let f = family();
    f.calluf.change_limit(&f.owner, &i128::MAX);
    f.calluf.cancel_change(&f.owner);
    f.wait(2 * DAY);
    assert_eq!(f.wallet().limit, LIMIT);

    // Lowering the limit also stops an older request to raise it.
    f.calluf.change_limit(&f.owner, &9_000);
    f.calluf.change_limit(&f.owner, &1_000);
    f.wait(2 * DAY);
    assert_eq!(f.wallet().limit, 1_000);
}

#[test]
fn a_new_trusted_person_needs_the_wait_and_a_yes() {
    let f = family();
    let mark = Address::generate(&f.env);
    f.calluf.change_trusted(&f.owner, &mark);
    f.wait(2 * DAY);
    assert_eq!(f.wallet().trusted, f.trusted);
    f.calluf.accept(&mark, &f.owner);
    assert_eq!(f.wallet().trusted, mark);
    // Old money still shows who really sent it.
    assert_eq!(f.wallet().received.first().unwrap().from, f.trusted);

    f.send(15_000);
    f.calluf.approve(&f.owner, &1);
    assert_eq!(f.signer(), mark);
    assert_eq!(f.calluf.owner_of(&mark), Some(f.owner.clone()));
    assert_eq!(f.calluf.owner_of(&f.trusted), None);
}

#[test]
fn a_new_trusted_person_who_says_yes_early_still_waits() {
    let f = family();
    let mark = Address::generate(&f.env);
    f.calluf.change_trusted(&f.owner, &mark);
    f.calluf.accept(&mark, &f.owner);
    f.wait(DAY - 1);
    assert_eq!(f.wallet().trusted, f.trusted);
    f.calluf.cancel_change(&f.owner);
    assert_eq!(f.calluf.owner_of(&mark), None);
    f.wait(DAY);
    assert_eq!(f.wallet().trusted, f.trusted);
}

#[test]
fn a_regular_payment_skips_the_call_up_to_its_monthly_limit() {
    let f = family();
    f.calluf.ask_regular(&f.owner, &f.shop, &15_000);
    assert_eq!(f.signer(), f.owner);
    assert!(!f.send(15_000));
    f.calluf.cancel(&f.owner, &1);

    f.calluf.accept_regular(&f.owner, &f.shop, &15_000);
    assert_eq!(f.signer(), f.trusted);
    f.wait(DAY - 1);
    assert_eq!(f.wallet().regulars.first().unwrap().limit, 0);
    f.wait(1);

    assert!(f.send(15_000));
    assert_eq!(f.token.balance(&f.shop), 15_000);
    // The daily allowance is untouched, and one peso more is held.
    assert_eq!(f.wallet().spent, 0);
    assert!(!f.send(1));
}

#[test]
fn a_regular_payment_is_never_added_without_a_yes() {
    let f = family();
    f.calluf.ask_regular(&f.owner, &f.shop, &15_000);
    f.wait(10 * DAY);
    assert!(!f.send(15_000));
}

#[test]
fn the_monthly_limit_restarts_with_the_calendar_month_in_manila() {
    let f = family();
    f.calluf.ask_regular(&f.owner, &f.shop, &15_000);
    f.calluf.accept_regular(&f.owner, &f.shop, &15_000);
    // START is 15 January 2027, 08:00 UTC. February starts in Manila at 16:00 UTC on 31 January.
    f.wait(16 * DAY + 8 * 3_600 - 1);
    assert!(f.send(15_000));
    assert_eq!(f.wallet().regulars.first().unwrap().spent, 15_000);
    f.wait(1);
    assert_eq!(f.wallet().regulars.first().unwrap().spent, 0);
    // 1 February to 1 March is only 28 days, and rent still goes out.
    assert!(f.send(15_000));
    f.wait(28 * DAY - 1);
    assert_eq!(f.wallet().regulars.first().unwrap().spent, 15_000);
    f.wait(1);
    assert!(f.send(10_000));
}

#[test]
fn a_higher_monthly_limit_needs_a_new_yes_and_a_lower_one_does_not() {
    let f = family();
    f.calluf.ask_regular(&f.owner, &f.shop, &10_000);
    f.calluf.accept_regular(&f.owner, &f.shop, &10_000);
    f.wait(DAY);
    f.calluf.ask_regular(&f.owner, &f.shop, &20_000);
    // The yes must match the amount that was asked.
    assert_eq!(
        f.calluf.try_accept_regular(&f.owner, &f.shop, &15_000),
        Err(Ok(Error::NoSuchRegular))
    );
    let regular = || f.wallet().regulars.first().unwrap();
    assert_eq!(regular().limit, 10_000);
    f.calluf.decline_regular(&f.owner, &f.shop);
    assert_eq!(f.signer(), f.trusted);
    assert_eq!((regular().limit, regular().wanted), (10_000, 0));

    f.calluf.ask_regular(&f.owner, &f.shop, &20_000);
    f.calluf.accept_regular(&f.owner, &f.shop, &20_000);
    // Asking for another amount after the yes needs a new yes.
    f.calluf.ask_regular(&f.owner, &f.shop, &90_000);
    f.wait(DAY);
    assert_eq!(regular().limit, 10_000);
    f.calluf.ask_regular(&f.owner, &f.shop, &2_000);
    assert_eq!((regular().limit, regular().wanted), (2_000, 0));
}

#[test]
fn removing_a_regular_payment_works_at_once() {
    let f = family();
    f.calluf.ask_regular(&f.owner, &f.shop, &15_000);
    f.calluf.accept_regular(&f.owner, &f.shop, &15_000);
    f.wait(DAY);
    f.calluf.remove_regular(&f.owner, &f.shop);
    assert_eq!(f.signer(), f.owner);
    assert!(!f.send(15_000));

    // A declined first request leaves nothing behind.
    f.calluf.ask_regular(&f.owner, &f.shop, &15_000);
    f.calluf.decline_regular(&f.owner, &f.shop);
    assert_eq!(f.wallet().regulars.len(), 0);
}

#[test]
fn the_trusted_person_can_stop_a_regular_payment_at_once() {
    let f = family();
    f.calluf.ask_regular(&f.owner, &f.shop, &15_000);
    // Nothing to stop before it is active. That request is declined instead.
    assert_eq!(
        f.calluf.try_stop_regular(&f.owner, &f.shop),
        Err(Ok(Error::NoSuchRegular))
    );
    f.calluf.accept_regular(&f.owner, &f.shop, &15_000);
    f.wait(DAY);
    assert!(f.send(4_000));
    // A higher limit that is already approved stops with it.
    f.calluf.ask_regular(&f.owner, &f.shop, &30_000);
    f.calluf.accept_regular(&f.owner, &f.shop, &30_000);
    f.calluf.stop_regular(&f.owner, &f.shop);
    assert_eq!(f.signer(), f.trusted);
    f.wait(DAY);

    let regular = || f.wallet().regulars.first().unwrap();
    assert_eq!((regular().limit, regular().wanted), (0, 0));
    // Back to the daily limit: small sends go out, a big one is held.
    assert!(f.send(1_000));
    assert_eq!(f.wallet().spent, 1_000);
    assert!(!f.send(15_000));

    // Starting again needs a new yes and a new wait.
    f.calluf.ask_regular(&f.owner, &f.shop, &15_000);
    assert_eq!((regular().limit, regular().wanted), (0, 15_000));
    f.calluf.accept_regular(&f.owner, &f.shop, &15_000);
    f.wait(DAY);
    assert_eq!(regular().limit, 15_000);
}

#[test]
fn bad_regular_payments_are_refused() {
    let f = family();
    let contract = f.calluf.address.clone();
    let ask = |to: &Address, limit: i128| f.calluf.try_ask_regular(&f.owner, to, &limit);
    assert_eq!(ask(&f.shop, 0), Err(Ok(Error::InvalidAmount)));
    assert_eq!(ask(&contract, 5), Err(Ok(Error::InvalidRecipient)));
    for _ in 0..MAX_REGULARS {
        assert!(ask(&Address::generate(&f.env), 5).is_ok());
    }
    assert_eq!(ask(&f.shop, 5), Err(Ok(Error::TooManyRegulars)));
}

#[test]
fn history_shows_who_how_much_when_and_how_it_ended() {
    let f = family();
    f.send(1_000);
    f.send(15_000);
    assert_eq!(f.calluf.history(&f.owner).len(), 1);
    f.calluf.reject(&f.owner, &2);
    f.send(20_000);
    f.wait(60);
    f.calluf.approve(&f.owner, &3);
    let history = f.calluf.history(&f.owner);
    let outcomes = [Outcome::Sent, Outcome::Rejected, Outcome::Approved];
    assert_eq!(history.len(), 3);
    for (payment, outcome) in history.iter().zip(outcomes) {
        assert_eq!((payment.outcome, payment.to), (outcome, f.shop.clone()));
    }
    let last = history.last().unwrap();
    assert_eq!((last.id, last.amount, last.at), (3, 20_000, START + 60));
    assert_eq!(f.wallet().resolved.first(), Some(last));
}

#[test]
fn history_keeps_the_latest_payments() {
    let f = family();
    for _ in 0..MAX_HISTORY + 2 {
        f.send(1);
    }
    let history = f.calluf.history(&f.owner);
    assert_eq!(history.len(), MAX_HISTORY);
    assert_eq!(history.first().unwrap().id, 3);
}

#[test]
fn every_action_needs_a_signature() {
    let f = family();
    f.send(15_000);
    f.calluf.ask_regular(&f.owner, &f.shop, &1);
    f.env.set_auths(&[]);
    let c = &f.calluf;
    let other = Address::generate(&f.env);
    assert!(c.try_setup(&other, &f.shop, &LIMIT).is_err());
    assert!(c.try_accept(&f.trusted, &f.owner).is_err());
    assert!(c.try_deposit(&f.owner, &1).is_err());
    assert!(c.try_send(&f.owner, &2, &f.shop, &1).is_err());
    assert!(c.try_approve(&f.owner, &1).is_err());
    assert!(c.try_reject(&f.owner, &1).is_err());
    assert!(c.try_cancel(&f.owner, &1).is_err());
    assert!(c.try_change_limit(&f.owner, &1).is_err());
    assert!(c.try_change_trusted(&f.owner, &other).is_err());
    assert!(c.try_cancel_change(&f.owner).is_err());
    assert!(c.try_ask_regular(&f.owner, &other, &1).is_err());
    assert!(c.try_accept_regular(&f.owner, &f.shop, &1).is_err());
    assert!(c.try_decline_regular(&f.owner, &f.shop).is_err());
    assert!(c.try_remove_regular(&f.owner, &f.shop).is_err());
    assert!(c.try_stop_regular(&f.owner, &f.shop).is_err());
    f.wait(DAY);
    assert!(c.try_release(&f.owner, &1).is_err());
}
