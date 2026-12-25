#![no_std]
//! Once: a shared assistance ledger for organisations that do not share data.
//!
//! Several aid organisations join one *response* (an emergency programme with a
//! common per-person entitlement). Before paying someone, an organisation turns
//! that person's ID into an opaque 32-byte *tag* with help from a threshold of
//! independent guardians (see `packages/core/src/oprf.ts`). The contract only
//! ever sees the tag. In one atomic call it looks up what the tag has already
//! received this period, pays no more than what is left, and records the result.
//!
//! The contract cannot tell whether a tag was derived honestly; `received` lets
//! an auditor re-derive a tag and compare. See `docs/SECURITY.md`.

mod types;

#[cfg(test)]
mod test;

use soroban_sdk::{contract, contractimpl, token::TokenClient, Address, BytesN, Env, String, Vec};
pub use types::*;

const DAY: u32 = 17_280;
const TTL_THRESHOLD: u32 = 30 * DAY;
const TTL_EXTEND_TO: u32 = 120 * DAY;

const MAX_GUARDIANS: u32 = 16;
const MAX_INITIAL_PARTNERS: u32 = 10;
const MAX_NAME_BYTES: u32 = 64;

#[contract]
pub struct Once;

#[contractimpl]
impl Once {
    /// Opens a response and returns its id. Anyone can coordinate one.
    ///
    /// `period_secs == 0` makes the cap apply once for the whole response;
    /// otherwise the entitlement renews every `period_secs`.
    pub fn open_response(
        env: Env,
        coordinator: Address,
        name: String,
        token: Address,
        cap: i128,
        period_secs: u64,
        guardians: GuardianSet,
        partners: Vec<PartnerInput>,
    ) -> Result<u32, Error> {
        coordinator.require_auth();
        check_name(&name)?;
        if cap <= 0 {
            return Err(Error::InvalidAmount);
        }
        let n = guardians.share_keys.len();
        // A threshold of one would let a single guardian test IDs on its own.
        if guardians.threshold < 2 || guardians.threshold > n || n > MAX_GUARDIANS {
            return Err(Error::InvalidGuardians);
        }
        if partners.len() > MAX_INITIAL_PARTNERS {
            return Err(Error::TooManyPartners);
        }

        let id: u32 = env.storage().instance().get(&DataKey::NextId).unwrap_or(1);
        env.storage().instance().set(&DataKey::NextId, &(id + 1));
        bump_instance(&env);

        put(
            &env,
            &DataKey::Response(id),
            &Response {
                coordinator: coordinator.clone(),
                name,
                token,
                cap,
                period_secs,
                opened_at: env.ledger().timestamp(),
                closed: false,
                guardians,
            },
        );
        ResponseOpened { response: id, coordinator, cap, period_secs }.publish(&env);

        for p in partners.iter() {
            write_partner(&env, id, p)?;
        }
        Ok(id)
    }

    /// Adds a partner, or renames / re-approves an existing one. Coordinator only.
    pub fn add_partner(env: Env, response: u32, partner: PartnerInput) -> Result<(), Error> {
        let r = load_response(&env, response)?;
        r.coordinator.require_auth();
        if r.closed {
            return Err(Error::ResponseClosed);
        }
        write_partner(&env, response, partner)
    }

    /// Stops a partner from paying out. Its remaining funds stay withdrawable.
    pub fn suspend_partner(env: Env, response: u32, org: Address) -> Result<(), Error> {
        load_response(&env, response)?.coordinator.require_auth();
        let mut p = load_partner(&env, response, &org)?;
        p.active = false;
        put(&env, &DataKey::Partner(response, org.clone()), &p);
        PartnerChanged { response, org, active: false }.publish(&env);
        Ok(())
    }

    /// Sets the field key that may call `assist` for `org`. It can never withdraw.
    pub fn set_operator(env: Env, response: u32, org: Address, operator: Address) -> Result<(), Error> {
        org.require_auth();
        let mut p = load_partner(&env, response, &org)?;
        p.operator = operator;
        put(&env, &DataKey::Partner(response, org), &p);
        Ok(())
    }

    /// Ends the response for good. Partners can still withdraw.
    pub fn close_response(env: Env, response: u32) -> Result<(), Error> {
        let mut r = load_response(&env, response)?;
        r.coordinator.require_auth();
        r.closed = true;
        put(&env, &DataKey::Response(response), &r);
        ResponseClosed { response }.publish(&env);
        Ok(())
    }

    /// Adds money to a partner's own budget. Budgets are never pooled, so each
    /// organisation stays accountable to its own donors.
    pub fn fund(env: Env, response: u32, org: Address, funder: Address, amount: i128) -> Result<i128, Error> {
        funder.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        let r = load_response(&env, response)?;
        if r.closed {
            return Err(Error::ResponseClosed);
        }
        let mut p = load_partner(&env, response, &org)?;

        // Credit what arrived, not what was asked for: the token is chosen by
        // the coordinator and may charge a fee on transfer.
        let token = TokenClient::new(&env, &r.token);
        let here = env.current_contract_address();
        let before = token.balance(&here);
        token.transfer(&funder, &here, &amount);
        let credited = token.balance(&here) - before;
        if credited <= 0 {
            return Err(Error::InvalidAmount);
        }

        p.budget += credited;
        put(&env, &DataKey::Partner(response, org.clone()), &p);
        Funded { response, org, amount: credited }.publish(&env);
        Ok(p.budget)
    }

    /// Returns unspent budget to the organisation itself.
    pub fn withdraw(env: Env, response: u32, org: Address, amount: i128) -> Result<i128, Error> {
        org.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        let r = load_response(&env, response)?;
        let mut p = load_partner(&env, response, &org)?;
        if p.budget < amount {
            return Err(Error::InsufficientBudget);
        }
        p.budget -= amount;
        put(&env, &DataKey::Partner(response, org.clone()), &p);
        TokenClient::new(&env, &r.token).transfer(&env.current_contract_address(), &org, &amount);
        Withdrawn { response, org, amount }.publish(&env);
        Ok(p.budget)
    }

    /// Pays `payee` up to `amount`, but never beyond what `tag` has left.
    ///
    /// A full overlap is a successful call that pays zero, not an error: it has
    /// to leave a public record, and a reverted transaction leaves none.
    pub fn assist(
        env: Env,
        response: u32,
        org: Address,
        tag: BytesN<32>,
        payee: Address,
        amount: i128,
    ) -> Result<Receipt, Error> {
        let r = load_response(&env, response)?;
        let mut p = load_partner(&env, response, &org)?;
        p.operator.require_auth();
        if r.closed {
            return Err(Error::ResponseClosed);
        }
        if !p.active {
            return Err(Error::PartnerSuspended);
        }
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }

        let period = current_period(&env, &r);
        let key = DataKey::Received(response, period, tag.clone());
        let already: i128 = env.storage().persistent().get(&key).unwrap_or(0);
        let paid = amount.min(r.cap - already);
        let withheld = amount - paid;
        if p.budget < paid {
            return Err(Error::InsufficientBudget);
        }

        p.budget -= paid;
        p.paid += paid;
        p.withheld = p.withheld.saturating_add(withheld);
        put(&env, &DataKey::Partner(response, org.clone()), &p);
        if paid > 0 {
            put(&env, &key, &(already + paid));
            TokenClient::new(&env, &r.token).transfer(&env.current_contract_address(), &payee, &paid);
        }

        let receipt = Receipt { period, paid, withheld, total: already + paid };
        Assisted { response, org, tag, paid, withheld }.publish(&env);
        Ok(receipt)
    }

    /// What `tag` has received in the current period.
    pub fn received(env: Env, response: u32, tag: BytesN<32>) -> Result<i128, Error> {
        let r = load_response(&env, response)?;
        let key = DataKey::Received(response, current_period(&env, &r), tag);
        Ok(env.storage().persistent().get(&key).unwrap_or(0))
    }

    pub fn response(env: Env, response: u32) -> Result<Response, Error> {
        load_response(&env, response)
    }

    pub fn partner(env: Env, response: u32, org: Address) -> Result<Partner, Error> {
        load_partner(&env, response, &org)
    }
}

fn write_partner(env: &Env, response: u32, input: PartnerInput) -> Result<(), Error> {
    check_name(&input.name)?;
    let key = DataKey::Partner(response, input.org.clone());
    let partner = match env.storage().persistent().get::<_, Partner>(&key) {
        // Keep money and counters; only the organisation may change its operator.
        Some(p) => Partner { name: input.name, active: true, ..p },
        None => Partner {
            name: input.name,
            operator: input.org.clone(),
            active: true,
            budget: 0,
            paid: 0,
            withheld: 0,
        },
    };
    put(env, &key, &partner);
    PartnerChanged { response, org: input.org, active: true }.publish(env);
    Ok(())
}

fn check_name(name: &String) -> Result<(), Error> {
    if name.is_empty() || name.len() > MAX_NAME_BYTES {
        return Err(Error::InvalidName);
    }
    Ok(())
}

fn current_period(env: &Env, r: &Response) -> u64 {
    (env.ledger().timestamp() - r.opened_at).checked_div(r.period_secs).unwrap_or(0)
}

fn load_response(env: &Env, id: u32) -> Result<Response, Error> {
    env.storage().persistent().get(&DataKey::Response(id)).ok_or(Error::UnknownResponse)
}

fn load_partner(env: &Env, id: u32, org: &Address) -> Result<Partner, Error> {
    env.storage()
        .persistent()
        .get(&DataKey::Partner(id, org.clone()))
        .ok_or(Error::UnknownPartner)
}

fn put<V: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: &DataKey, value: &V) {
    let store = env.storage().persistent();
    store.set(key, value);
    store.extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND_TO);
    bump_instance(env);
}

fn bump_instance(env: &Env) {
    env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}
