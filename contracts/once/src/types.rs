use soroban_sdk::{contracterror, contractevent, contracttype, Address, BytesN, String, Vec};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    UnknownResponse = 1,
    UnknownPartner = 2,
    ResponseClosed = 3,
    PartnerSuspended = 4,
    InvalidAmount = 5,
    InsufficientBudget = 6,
    InvalidGuardians = 7,
    InvalidName = 8,
    TooManyPartners = 9,
}

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    NextId,
    Response(u32),
    Partner(u32, Address),
    /// (response, period, tag) -> amount received
    Received(u32, u64, BytesN<32>),
}

/// Public keys of the threshold OPRF, as compressed BLS12-381 G2 points.
/// Clients read them here and verify every guardian answer against them, so a
/// guardian server cannot swap its own key.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GuardianSet {
    pub threshold: u32,
    pub group_key: BytesN<96>,
    /// Guardian `i` (1-based) holds the share for `share_keys[i - 1]`.
    pub share_keys: Vec<BytesN<96>>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Response {
    pub coordinator: Address,
    pub name: String,
    pub token: Address,
    /// Most one person may receive per period, across all partners.
    pub cap: i128,
    pub period_secs: u64,
    pub opened_at: u64,
    pub closed: bool,
    pub guardians: GuardianSet,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PartnerInput {
    pub org: Address,
    pub name: String,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Partner {
    pub name: String,
    pub operator: Address,
    pub active: bool,
    pub budget: i128,
    pub paid: i128,
    /// Requested but not paid because the person had already received it.
    pub withheld: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Receipt {
    pub period: u64,
    pub paid: i128,
    pub withheld: i128,
    pub total: i128,
}

#[contractevent]
pub struct ResponseOpened {
    #[topic]
    pub response: u32,
    pub coordinator: Address,
    pub cap: i128,
    pub period_secs: u64,
}

#[contractevent]
pub struct ResponseClosed {
    #[topic]
    pub response: u32,
}

#[contractevent]
pub struct PartnerChanged {
    #[topic]
    pub response: u32,
    #[topic]
    pub org: Address,
    pub active: bool,
}

#[contractevent]
pub struct Funded {
    #[topic]
    pub response: u32,
    #[topic]
    pub org: Address,
    pub amount: i128,
}

#[contractevent]
pub struct Withdrawn {
    #[topic]
    pub response: u32,
    #[topic]
    pub org: Address,
    pub amount: i128,
}

#[contractevent]
pub struct Assisted {
    #[topic]
    pub response: u32,
    #[topic]
    pub org: Address,
    pub tag: BytesN<32>,
    pub paid: i128,
    pub withheld: i128,
}
