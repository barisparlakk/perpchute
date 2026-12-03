use anchor_lang::prelude::*;

#[error_code]
pub enum RipcordError {
    #[msg("Guard is paused by the admin")]
    GuardPaused,
    #[msg("Protection is not active")]
    ProtectionInactive,
    #[msg("Policy is out of bounds")]
    PolicyOutOfBounds,
    #[msg("Target score must be below trigger score")]
    TargetNotBelowTrigger,
    #[msg("Trader account is not the Phoenix PDA for this owner and indices")]
    TraderMismatch,
    #[msg("Account is not at risk")]
    NotAtRisk,
    #[msg("Cooldown is still active")]
    CooldownActive,
    #[msg("Rescue size exceeds max_step_bps")]
    StepTooLarge,
    #[msg("Rescue would exceed max_total_bps for the window")]
    WindowCapExceeded,
    #[msg("Order must be reduce-only and opposite to the position")]
    NotReduceOnly,
    #[msg("Limit price outside max_slippage_bps band")]
    SlippageTooHigh,
    #[msg("Health did not improve enough")]
    HealthDidNotImprove,
    #[msg("Hawkeye return data missing or invalid")]
    InvalidHealthData,
    #[msg("Escrow balance too low")]
    InsufficientEscrow,
    #[msg("Arithmetic overflow")]
    MathOverflow,
    #[msg("Invalid amount")]
    InvalidAmount,
    #[msg("Remaining accounts do not match the counts in params")]
    InvalidRemainingAccounts,
    #[msg("Not implemented yet")]
    NotImplemented,
    #[msg("Orderbook is not a Phoenix orderbook for the requested symbol")]
    MarketMismatch,
    #[msg("Rescue kind or policy mode not supported yet")]
    UnsupportedKind,
    #[msg("Signer is not the program's upgrade authority")]
    NotUpgradeAuthority,
    #[msg("Signer is not the Guard admin")]
    NotAdmin,
    #[msg("No risk-increasing order was cancelled: maintenance margin did not drop")]
    NothingToCancel,
    #[msg("Protocol fee above MAX_PROTOCOL_FEE_BPS")]
    ProtocolFeeTooHigh,
    #[msg("Treasury must be the admin's USDC ATA, passed after the Phoenix accounts")]
    InvalidTreasury,
}
