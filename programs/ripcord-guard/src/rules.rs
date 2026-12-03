//! Pure rescue rules (SPEC §5.3), checked math only. Unit-tested here; the on-chain path in
//! `instructions/rescue.rs` only wires them to Hawkeye/Phoenix.

use crate::constants::BPS_DENOMINATOR;

/// Account-level margin from Hawkeye `view_margin`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Margin {
    pub maintenance_margin: u64,
    pub effective_collateral: i64,
    pub risk_tier: u8,
}

/// One asset's position from Hawkeye `view_margin_for_asset`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct AssetPosition {
    /// Signed: > 0 long, < 0 short.
    pub base_lots: i64,
    pub mark_price_ticks: u64,
    /// Signed position value in quote lots (= USDC atoms, D-106).
    pub position_value_quote_lots: i64,
}

/// `maintenance_margin × 1000 / effective_collateral` (D-104), saturating. Collateral ≤ 0 → max.
pub fn score(m: &Margin) -> u32 {
    if m.effective_collateral <= 0 {
        return u32::MAX;
    }
    let s = u128::from(m.maintenance_margin) * 1000 / (m.effective_collateral as u128);
    u32::try_from(s).unwrap_or(u32::MAX)
}

/// I3: `score >= trigger`, as an exact cross-multiplication (no rounding).
pub fn at_risk(m: &Margin, trigger_score: u16) -> bool {
    if m.effective_collateral <= 0 {
        return true;
    }
    u128::from(m.maintenance_margin) * 1000
        >= u128::from(trigger_score) * (m.effective_collateral as u128)
}

/// Step 8: `post_score + min_improvement <= pre_score`, exact:
/// `post.mm·1000·pre.eff + k·pre.eff·post.eff <= pre.mm·1000·post.eff`.
/// `None` on u128 overflow (only for absurd inputs, ~1e19 quote lots); callers fail with
/// `MathOverflow`, so overflow can never pass a rescue.
pub fn improved(pre: &Margin, post: &Margin, min_improvement: u16) -> Option<bool> {
    if post.effective_collateral <= 0 {
        return Some(false);
    }
    if pre.effective_collateral <= 0 {
        return Some(true); // underwater → positive collateral is an improvement
    }
    let pre_eff = pre.effective_collateral as u128;
    let post_eff = post.effective_collateral as u128;
    let lhs = u128::from(post.maintenance_margin)
        .checked_mul(1000)?
        .checked_mul(pre_eff)?
        .checked_add(u128::from(min_improvement).checked_mul(pre_eff)?.checked_mul(post_eff)?)?;
    let rhs = u128::from(pre.maintenance_margin)
        .checked_mul(1000)?
        .checked_mul(post_eff)?;
    Some(lhs <= rhs)
}

/// I4: largest order allowed this rescue, `|position| × max_step_bps / 10_000` (floor).
pub fn max_step_lots(abs_base_lots: u64, max_step_bps: u16) -> u64 {
    let v = u128::from(abs_base_lots) * u128::from(max_step_bps) / u128::from(BPS_DENOMINATOR);
    v as u64 // ≤ abs_base_lots
}

/// Fraction of the position an order of `size_lots` closes, in bps, rounded up.
pub fn step_bps(size_lots: u64, abs_base_lots: u64) -> Option<u16> {
    if abs_base_lots == 0 {
        return None;
    }
    let num = u128::from(size_lots).checked_mul(u128::from(BPS_DENOMINATOR))?;
    let den = u128::from(abs_base_lots);
    let v = num.checked_add(den - 1)? / den;
    u16::try_from(v).ok()
}

/// I4 window: returns the new `(window_start_slot, window_reduced_bps)` or `None` if the cap
/// would be exceeded. The window restarts once `window_slots` have passed.
pub fn apply_window(
    now: u64,
    window_start_slot: u64,
    window_reduced_bps: u16,
    step_bps: u16,
    max_total_bps: u16,
    window_slots: u64,
) -> Option<(u64, u16)> {
    let (start, used) = if now.saturating_sub(window_start_slot) >= window_slots {
        (now, 0u16)
    } else {
        (window_start_slot, window_reduced_bps)
    };
    let total = used.checked_add(step_bps)?;
    (total <= max_total_bps).then_some((start, total))
}

/// I7: the worst acceptable price stays within `max_slippage_bps` of mark.
/// Reducing a long sells: `limit >= mark·(1 − s)`. Reducing a short buys: `limit <= mark·(1 + s)`.
pub fn limit_within_band(reduce_long: bool, limit_price: u64, mark: u64, max_slippage_bps: u16) -> bool {
    if limit_price == 0 || mark == 0 {
        return false;
    }
    let d = u128::from(BPS_DENOMINATOR);
    let s = u128::from(max_slippage_bps);
    let mark = u128::from(mark);
    let limit = u128::from(limit_price);
    if reduce_long {
        limit * d >= mark * (d - s.min(d))
    } else {
        limit * d <= mark * (d + s)
    }
}

/// I5: `min(base + notional·bps/10_000, cap, escrow)`.
pub fn bounty(base: u64, bps: u16, cap: u64, notional_reduced: u64, escrow: u64) -> u64 {
    let variable = u128::from(notional_reduced) * u128::from(bps) / u128::from(BPS_DENOMINATOR);
    let total = u128::from(base).saturating_add(variable);
    let total = u64::try_from(total).unwrap_or(u64::MAX);
    total.min(cap).min(escrow)
}

/// The treasury's share of a bounty (D-112): floor, so rounding favours the rescuer.
pub fn protocol_fee(bounty: u64, fee_bps: u16) -> Option<u64> {
    let fee = u128::from(bounty).checked_mul(u128::from(fee_bps))? / u128::from(BPS_DENOMINATOR);
    u64::try_from(fee).ok().filter(|f| *f <= bounty)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn m(mm: u64, eff: i64) -> Margin {
        Margin { maintenance_margin: mm, effective_collateral: eff, risk_tier: 0 }
    }

    #[test]
    fn score_and_trigger() {
        assert_eq!(score(&m(800, 1000)), 800);
        assert_eq!(score(&m(1, 0)), u32::MAX);
        assert_eq!(score(&m(1, -5)), u32::MAX);
        assert!(at_risk(&m(800, 1000), 800));
        assert!(!at_risk(&m(799, 1000), 800));
        // Rounding must not hide risk: 7999/10000 = 799.9 → not at 800; 8000/10000 → at.
        assert!(!at_risk(&m(7999, 10_000), 800));
        assert!(at_risk(&m(8000, 10_000), 800));
        assert!(at_risk(&m(1, 0), 800));
    }

    #[test]
    fn improvement_is_exact() {
        // 900 → 840 with k=50: improved; 900 → 860: not.
        assert_eq!(improved(&m(900, 1000), &m(840, 1000), 50), Some(true));
        assert_eq!(improved(&m(900, 1000), &m(851, 1000), 50), Some(false));
        assert_eq!(improved(&m(900, 1000), &m(850, 1000), 50), Some(true));
        // Well-collateralised account where integer scores are both 0 (D-102).
        let pre = m(8_040_000, 9_999_998_715_580);
        let post = m(6_365_000, 9_999_998_448_167);
        assert_eq!(score(&pre), 0);
        assert_eq!(improved(&pre, &post, 0), Some(true));
        assert_eq!(improved(&post, &pre, 0), Some(false));
        assert_eq!(improved(&m(1, -1), &m(1, 10), 50), Some(true));
        assert_eq!(improved(&m(1, 10), &m(1, 0), 0), Some(false));
        // $1B-scale accounts (1e15 quote lots) fit in u128; absurd values fail closed (None).
        let big = 1_000_000_000_000_000;
        assert_eq!(improved(&m(big, big as i64), &m(big - 1, big as i64), 0), Some(true));
        assert_eq!(improved(&m(u64::MAX, i64::MAX), &m(u64::MAX, i64::MAX), u16::MAX), None);
    }

    #[test]
    fn step_and_window() {
        assert_eq!(max_step_lots(100, 2500), 25);
        assert_eq!(max_step_lots(3, 2500), 0);
        assert_eq!(step_bps(25, 100), Some(2500));
        assert_eq!(step_bps(1, 3), Some(3334)); // rounds up: never under-counts
        assert_eq!(step_bps(1, 0), None);
        // 7500 cap: 3 × 2500 fits, a 4th does not, until the window rolls.
        let w = 216_000;
        let (s, u) = apply_window(10, 0, 0, 2500, 7500, w).unwrap();
        let (s, u) = apply_window(20, s, u, 2500, 7500, w).unwrap();
        let (s, u) = apply_window(30, s, u, 2500, 7500, w).unwrap();
        assert_eq!(u, 7500);
        assert_eq!(apply_window(40, s, u, 1, 7500, w), None);
        assert_eq!(apply_window(s + w, s, u, 2500, 7500, w), Some((s + w, 2500)));
    }

    #[test]
    fn slippage_band() {
        // mark 10_000, 1% band.
        assert!(limit_within_band(true, 9_900, 10_000, 100));
        assert!(!limit_within_band(true, 9_899, 10_000, 100));
        assert!(limit_within_band(false, 10_100, 10_000, 100));
        assert!(!limit_within_band(false, 10_101, 10_000, 100));
        assert!(!limit_within_band(true, 0, 10_000, 100));
    }

    #[test]
    fn bounty_caps() {
        // base 0.05 + 0.1% of $1000 = 0.05 + 1.00
        assert_eq!(bounty(50_000, 10, 5_000_000, 1_000_000_000, u64::MAX), 1_050_000);
        assert_eq!(bounty(50_000, 10, 500_000, 1_000_000_000, u64::MAX), 500_000);
        assert_eq!(bounty(50_000, 10, 5_000_000, 1_000_000_000, 70_000), 70_000);
        assert_eq!(bounty(u64::MAX, 100, u64::MAX, u64::MAX, 7), 7);
    }

    #[test]
    fn protocol_fee_is_a_floored_share() {
        assert_eq!(protocol_fee(1_050_000, 0), Some(0));
        assert_eq!(protocol_fee(1_050_000, 1_000), Some(105_000));
        // 9 atoms at 10%: 0.9 → 0, the rescuer keeps the remainder.
        assert_eq!(protocol_fee(9, 1_000), Some(0));
        assert_eq!(protocol_fee(u64::MAX, 2_000), Some(u64::MAX / 5));
        assert_eq!(protocol_fee(u64::MAX, 10_000), Some(u64::MAX));
        // A fee above 100% is refused rather than paying more than the bounty.
        assert_eq!(protocol_fee(10_000, 10_001), None);
    }
}
