#![cfg(test)]
extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    vec, Address, BytesN, Env, IntoVal, String,
};

const CAP: i128 = 100;
const BUDGET: i128 = 1_000;
const WEEK: u64 = 604_800;

struct World {
    env: Env,
    once: OnceClient<'static>,
    token: TokenClient<'static>,
    id: u32,
    north: Address,
    harbour: Address,
}

fn guardians(env: &Env, threshold: u32, n: u32) -> GuardianSet {
    let key = BytesN::from_array(env, &[1; 96]);
    let mut share_keys = vec![env];
    for _ in 0..n {
        share_keys.push_back(key.clone());
    }
    GuardianSet { threshold, group_key: key, share_keys }
}

fn world(period_secs: u64) -> World {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_000_000);
    let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
    let once = OnceClient::new(&env, &env.register(Once, ()));
    let (north, harbour) = (Address::generate(&env), Address::generate(&env));
    let input = |org: &Address, n: &str| PartnerInput { org: org.clone(), name: String::from_str(&env, n) };
    let id = once.open_response(
        &Address::generate(&env),
        &String::from_str(&env, "Winter response"),
        &sac.address(),
        &CAP,
        &period_secs,
        &guardians(&env, 2, 3),
        &vec![&env, input(&north, "North Relief"), input(&harbour, "Harbour Aid")],
    );
    for org in [&north, &harbour] {
        StellarAssetClient::new(&env, &sac.address()).mint(org, &BUDGET);
        once.fund(&id, org, org, &BUDGET);
    }
    let token = TokenClient::new(&env, &sac.address());
    World { env, once, token, id, north, harbour }
}

impl World {
    fn tag(&self, n: u8) -> BytesN<32> {
        BytesN::from_array(&self.env, &[n; 32])
    }
    fn person(&self) -> Address {
        Address::generate(&self.env)
    }
}

#[test]
fn second_organisation_cannot_pay_the_same_person_again() {
    let w = world(0);
    let (a, b) = (w.person(), w.person());
    let first = w.once.assist(&w.id, &w.north, &w.tag(1), &a, &CAP);
    assert_eq!((first.paid, first.withheld), (CAP, 0));

    // Different organisation, different wallet, same person.
    let second = w.once.assist(&w.id, &w.harbour, &w.tag(1), &b, &CAP);
    assert_eq!((second.paid, second.withheld, second.total), (0, CAP, CAP));
    assert_eq!(w.token.balance(&b), 0);

    let harbour = w.once.partner(&w.id, &w.harbour);
    assert_eq!((harbour.budget, harbour.paid, harbour.withheld), (BUDGET, 0, CAP));
}

#[test]
fn partial_help_is_topped_up_to_the_cap() {
    let w = world(0);
    let p = w.person();
    w.once.assist(&w.id, &w.north, &w.tag(1), &p, &60);
    let r = w.once.assist(&w.id, &w.harbour, &w.tag(1), &p, &60);
    assert_eq!((r.paid, r.withheld, r.total), (40, 20, CAP));
    assert_eq!(w.token.balance(&p), CAP);
    assert_eq!(w.once.received(&w.id, &w.tag(1)), CAP);
}

#[test]
fn different_people_do_not_affect_each_other() {
    let w = world(0);
    w.once.assist(&w.id, &w.north, &w.tag(1), &w.person(), &CAP);
    assert_eq!(w.once.assist(&w.id, &w.north, &w.tag(2), &w.person(), &CAP).paid, CAP);
}

#[test]
fn entitlement_renews_exactly_at_the_period_boundary() {
    let w = world(WEEK);
    let p = w.person();
    w.once.assist(&w.id, &w.north, &w.tag(1), &p, &CAP);
    w.env.ledger().set_timestamp(1_000_000 + WEEK - 1);
    assert_eq!(w.once.assist(&w.id, &w.north, &w.tag(1), &p, &CAP).paid, 0);
    w.env.ledger().set_timestamp(1_000_000 + WEEK);
    let r = w.once.assist(&w.id, &w.north, &w.tag(1), &p, &CAP);
    assert_eq!((r.period, r.paid), (1, CAP));
}

#[test]
fn zero_period_never_renews() {
    let w = world(0);
    w.once.assist(&w.id, &w.north, &w.tag(1), &w.person(), &CAP);
    w.env.ledger().set_timestamp(1_000_000 + 52 * WEEK);
    assert_eq!(w.once.assist(&w.id, &w.north, &w.tag(1), &w.person(), &CAP).paid, 0);
}

#[test]
fn a_partner_cannot_spend_another_partners_budget() {
    let w = world(0);
    w.once.withdraw(&w.id, &w.north, &(BUDGET - 10));
    let res = w.once.try_assist(&w.id, &w.north, &w.tag(1), &w.person(), &50);
    assert_eq!(res, Err(Ok(Error::InsufficientBudget)));
    assert_eq!(w.once.received(&w.id, &w.tag(1)), 0);
    assert_eq!(w.once.partner(&w.id, &w.harbour).budget, BUDGET);
    assert_eq!(
        w.once.try_withdraw(&w.id, &w.north, &11),
        Err(Ok(Error::InsufficientBudget))
    );
}

#[test]
fn a_second_response_is_isolated() {
    let w = world(0);
    w.once.assist(&w.id, &w.north, &w.tag(1), &w.person(), &CAP);
    let other = w.once.open_response(
        &w.north,
        &String::from_str(&w.env, "Other"),
        &w.token.address,
        &CAP,
        &0,
        &guardians(&w.env, 2, 2),
        &vec![&w.env],
    );
    assert_eq!(other, w.id + 1);
    assert_eq!(w.once.received(&other, &w.tag(1)), 0);
    assert_eq!(
        w.once.try_assist(&other, &w.north, &w.tag(1), &w.person(), &1),
        Err(Ok(Error::UnknownPartner))
    );
}

#[test]
fn field_operator_can_assist_but_the_organisation_key_no_longer_can() {
    let w = world(0);
    let operator = Address::generate(&w.env);
    w.once.set_operator(&w.id, &w.north, &operator);
    let payee = w.person();
    let call = |signer: &Address| {
        w.once
            .mock_auths(&[MockAuth {
                address: signer,
                invoke: &MockAuthInvoke {
                    contract: &w.once.address,
                    fn_name: "assist",
                    args: (w.id, &w.north, w.tag(1), &payee, 10_i128).into_val(&w.env),
                    sub_invokes: &[],
                },
            }])
            .try_assist(&w.id, &w.north, &w.tag(1), &payee, &10)
            .is_ok()
    };
    assert!(!call(&w.north));
    assert!(call(&operator));
}

#[test]
fn field_operator_cannot_withdraw() {
    let w = world(0);
    let operator = Address::generate(&w.env);
    w.once.set_operator(&w.id, &w.north, &operator);
    let res = w
        .once
        .mock_auths(&[MockAuth {
            address: &operator,
            invoke: &MockAuthInvoke {
                contract: &w.once.address,
                fn_name: "withdraw",
                args: (w.id, &w.north, 10_i128).into_val(&w.env),
                sub_invokes: &[],
            },
        }])
        .try_withdraw(&w.id, &w.north, &10);
    assert!(res.is_err());
}

#[test]
fn every_privileged_call_needs_a_signature() {
    let w = world(0);
    w.env.set_auths(&[]);
    let input = PartnerInput { org: w.person(), name: String::from_str(&w.env, "X") };
    assert!(w.once.try_add_partner(&w.id, &input).is_err());
    assert!(w.once.try_suspend_partner(&w.id, &w.north).is_err());
    assert!(w.once.try_close_response(&w.id).is_err());
    assert!(w.once.try_set_operator(&w.id, &w.north, &w.harbour).is_err());
    assert!(w.once.try_fund(&w.id, &w.north, &w.north, &1).is_err());
    assert!(w.once.try_withdraw(&w.id, &w.north, &1).is_err());
    assert!(w.once.try_assist(&w.id, &w.north, &w.tag(1), &w.north, &1).is_err());
}

#[test]
fn suspended_partner_keeps_its_money_and_history() {
    let w = world(0);
    w.once.assist(&w.id, &w.north, &w.tag(1), &w.person(), &40);
    w.once.suspend_partner(&w.id, &w.north);
    assert_eq!(
        w.once.try_assist(&w.id, &w.north, &w.tag(2), &w.person(), &1),
        Err(Ok(Error::PartnerSuspended))
    );
    let name = String::from_str(&w.env, "North Relief");
    w.once.add_partner(&w.id, &PartnerInput { org: w.north.clone(), name });
    let p = w.once.partner(&w.id, &w.north);
    assert_eq!((p.active, p.budget, p.paid), (true, BUDGET - 40, 40));
    w.once.suspend_partner(&w.id, &w.north);
    assert_eq!(w.once.withdraw(&w.id, &w.north, &(BUDGET - 40)), 0);
}

#[test]
fn closed_response_only_allows_withdrawals() {
    let w = world(0);
    w.once.close_response(&w.id);
    let closed = Err(Ok(Error::ResponseClosed));
    assert_eq!(w.once.try_assist(&w.id, &w.north, &w.tag(1), &w.person(), &1), closed);
    assert_eq!(w.once.try_fund(&w.id, &w.north, &w.north, &1), Err(Ok(Error::ResponseClosed)));
    assert_eq!(w.once.withdraw(&w.id, &w.north, &BUDGET), 0);
    assert_eq!(w.token.balance(&w.north), BUDGET);
}

#[test]
fn rejects_bad_amounts_and_guardian_sets() {
    let w = world(0);
    for bad in [0, -1, i128::MIN] {
        let e = Err(Ok(Error::InvalidAmount));
        assert_eq!(w.once.try_assist(&w.id, &w.north, &w.tag(1), &w.person(), &bad), e);
        assert_eq!(w.once.try_withdraw(&w.id, &w.north, &bad), Err(Ok(Error::InvalidAmount)));
        assert_eq!(w.once.try_fund(&w.id, &w.north, &w.north, &bad), Err(Ok(Error::InvalidAmount)));
    }
    for (t, n) in [(0, 3), (1, 3), (4, 3), (2, 17)] {
        let res = w.once.try_open_response(
            &w.north,
            &String::from_str(&w.env, "Bad"),
            &w.token.address,
            &CAP,
            &0,
            &guardians(&w.env, t, n),
            &vec![&w.env],
        );
        assert_eq!(res, Err(Ok(Error::InvalidGuardians)));
    }
}

#[test]
fn huge_request_is_clamped_without_overflow() {
    let w = world(0);
    let r = w.once.assist(&w.id, &w.north, &w.tag(1), &w.person(), &i128::MAX);
    assert_eq!((r.paid, r.withheld), (CAP, i128::MAX - CAP));
}

/// Random interleavings must never break the two invariants that matter.
#[test]
fn invariants_hold_under_random_activity() {
    let w = world(0);
    let payees: std::vec::Vec<Address> = (0..4).map(|_| w.person()).collect();
    let mut seed: u64 = 0x5eed;
    let mut next = |n: u64| {
        seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        (seed >> 33) % n
    };
    for _ in 0..300 {
        let org = if next(2) == 0 { &w.north } else { &w.harbour };
        let who = next(4) as usize;
        let amount = next(70) as i128 + 1;
        let _ = w.once.try_assist(&w.id, org, &w.tag(who as u8), &payees[who], &amount);

        for (i, p) in payees.iter().enumerate() {
            let got = w.once.received(&w.id, &w.tag(i as u8));
            assert!(got <= CAP, "nobody exceeds the cap");
            assert_eq!(got, w.token.balance(p), "ledger matches money moved");
        }
        let held = w.token.balance(&w.once.address);
        let budgets = w.once.partner(&w.id, &w.north).budget + w.once.partner(&w.id, &w.harbour).budget;
        assert_eq!(held, budgets, "contract is always solvent");
    }
    assert!(payees.iter().all(|p| w.token.balance(p) == CAP));
}
