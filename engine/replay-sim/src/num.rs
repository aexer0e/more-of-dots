//! Arithmetic that reproduces the game's Python and NumPy results bit for bit.

use num_bigint::BigInt;
use num_traits::{One, ToPrimitive, Zero};
use std::cmp::Ordering;

const POW10: [f64; 10] = [1.0, 10.0, 100.0, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9];

/// NumPy's round: scale, round half to even, unscale.
pub fn numpy_round(value: f64, digits: usize) -> f64 {
    let scale = POW10[digits];
    (value * scale).round_ties_even() / scale
}

fn parts(value: f64) -> (u64, i32) {
    let bits = value.to_bits();
    let exponent = ((bits >> 52) & 0x7ff) as i32;
    let mut mantissa = bits & 0x000f_ffff_ffff_ffff;
    if exponent != 0 {
        mantissa |= 1 << 52;
    }
    (mantissa, if exponent == 0 { -1074 } else { exponent - 1023 - 52 })
}

/// Python's round(float, digits) rounds the exact binary input. Multiplying
/// by 10^digits first can turn a nearby value into a tie, as with 2.675.
pub fn python_round(value: f64, digits: usize) -> f64 {
    if !value.is_finite() || value == 0.0 {
        return value;
    }
    // When value * 10^digits is clearly away from a tie, the rounded product is the
    // exact rounding: below 1e9 the product is within 1.2e-7 of the exact one.
    if digits <= 9 {
        let scaled = value * POW10[digits];
        if scaled.abs() < 1e9 {
            let floor = scaled.floor();
            let fraction = scaled - floor;
            if (fraction - 0.5).abs() > 1e-6 {
                // `scaled.round()` away from a tie, without a library call: the
                // nearest whole number, with the sign of `scaled` when it is zero.
                let rounded = if fraction > 0.5 { floor + 1.0 } else { floor };
                return rounded.copysign(scaled) / POW10[digits];
            }
        }
    }
    let negative = value.is_sign_negative();
    let (significand, exponent) = parts(value);
    let pow10 = 10u128.pow(digits as u32);
    let rounded = if exponent < 0 && exponent > -120 && digits <= 9 {
        let numerator = significand as u128 * pow10;
        let shift = (-exponent) as u32;
        let quotient = numerator >> shift;
        let remainder = numerator & ((1u128 << shift) - 1);
        let twice = remainder << 1;
        let half = 1u128 << shift;
        let quotient = if twice > half || (twice == half && quotient & 1 == 1) { quotient + 1 } else { quotient };
        quotient as f64 / POW10[digits]
    } else {
        let mut numerator = BigInt::from(significand) * BigInt::from(pow10);
        let mut denominator = BigInt::one();
        if exponent >= 0 {
            numerator <<= exponent as usize;
        } else {
            denominator <<= (-exponent) as usize;
        }
        let mut quotient = &numerator / &denominator;
        let remainder = &numerator % &denominator;
        let comparison = (remainder * 2u32).cmp(&denominator);
        if comparison == Ordering::Greater || (comparison == Ordering::Equal && (&quotient % 2u32) != BigInt::zero()) {
            quotient += 1u32;
        }
        quotient.to_f64().unwrap_or(f64::INFINITY) / 10f64.powi(digits as i32)
    };
    if negative {
        -rounded
    } else {
        rounded
    }
}

fn big_parts(value: f64) -> (BigInt, i32) {
    let (mantissa, exponent) = parts(value);
    (BigInt::from(mantissa), exponent)
}

fn compare_scaled(a: &BigInt, ae: i32, b: &BigInt, be: i32) -> Ordering {
    let common = ae.min(be);
    let left = a << ((ae - common) as usize);
    let right = b << ((be - common) as usize);
    left.cmp(&right)
}

fn two_sum(a: f64, b: f64) -> (f64, f64) {
    let sum = a + b;
    let v = sum - a;
    (sum, (a - (sum - v)) + (b - v))
}

fn split(a: f64) -> (f64, f64) {
    let c = 134217729.0 * a;
    let high = c - (c - a);
    (high, a - high)
}

/// `a * b` exactly, as the rounded product and its error (Dekker).
fn two_product(a: f64, b: f64) -> (f64, f64) {
    let product = a * b;
    let (ah, al) = split(a);
    let (bh, bl) = split(b);
    (product, ((ah * bh - product) + ah * bl + al * bh) + al * bl)
}

/// How x² + y² compares with the square of the midpoint of the adjacent doubles
/// `a` < `b`, when double-double arithmetic settles it: every product is exact and
/// the sum's error is far below the margin. None when it is too close to call, or
/// the values are beyond the range where the products are exact.
fn midpoint_order(x: f64, y: f64, a: f64, b: f64) -> Option<Ordering> {
    const LOW: f64 = 1e-130;
    const HIGH: f64 = 1e130;
    let in_range = |v: f64| v == 0.0 || (LOW..=HIGH).contains(&v);
    if !(in_range(x) && in_range(y) && a >= LOW && b <= HIGH) {
        return None;
    }
    // The midpoint is a + half; b - a, a power of two, and half are exact, so
    // midpoint² = a² + a(b - a) + half², each part exact.
    let half = (b - a) * 0.5;
    let (q1, f1) = two_product(x, x);
    let (q2, f2) = two_product(y, y);
    let (p1, e1) = two_product(a, a);
    let (p2, p3) = (a * (b - a), half * half);
    let (mut high, mut low) = (0.0, 0.0);
    for term in [q1, q2, -p1, -p2, f1, f2, -e1, -p3] {
        let (sum, error) = two_sum(high, term);
        high = sum;
        low += error;
    }
    let difference = high + low;
    let margin = (q1 + q2) * 2f64.powi(-90);
    if difference > margin {
        Some(Ordering::Greater)
    } else if difference < -margin {
        Some(Ordering::Less)
    } else {
        None
    }
}

/// Python's math.hypot, which returns the nearest binary64 root. The platform
/// hypot can differ by one ULP on replay collision vectors.
pub fn python_hypot(x: f64, y: f64) -> f64 {
    let x = x.abs();
    let y = y.abs();
    let mut result = x.hypot(y);
    if !result.is_finite() || result == 0.0 {
        return result;
    }
    // The exact sum of squares is only made when a comparison is too close to call
    // in double-double arithmetic (`midpoint_order`).
    let mut exact: Option<(BigInt, i32)> = None;
    let mut compare_midpoint = |a: f64, b: f64| {
        if let Some(order) = midpoint_order(x, y, a, b) {
            return order;
        }
        let (sum, sum_exponent) = exact.get_or_insert_with(|| {
            let (xm, xe) = big_parts(x);
            let (ym, ye) = big_parts(y);
            let sum_exponent = (xe * 2).min(ye * 2);
            let sum = ((&xm * &xm) << ((xe * 2 - sum_exponent) as usize)) + ((&ym * &ym) << ((ye * 2 - sum_exponent) as usize));
            (sum, sum_exponent)
        });
        let (sum, sum_exponent) = (&*sum, *sum_exponent);
        let (am, ae) = big_parts(a);
        let (bm, be) = big_parts(b);
        let exponent = ae.min(be);
        let midpoint = (am << ((ae - exponent) as usize)) + (bm << ((be - exponent) as usize));
        compare_scaled(sum, sum_exponent, &(&midpoint * &midpoint), (exponent - 1) * 2)
    };
    loop {
        let odd = result.to_bits() & 1 != 0;
        let previous = result.next_down();
        let next = result.next_up();
        let low = compare_midpoint(previous, result);
        if low == Ordering::Less || (low == Ordering::Equal && odd) {
            result = previous;
            continue;
        }
        if next.is_finite() {
            let high = compare_midpoint(result, next);
            if high == Ordering::Greater || (high == Ordering::Equal && odd) {
                result = next;
                continue;
            }
        }
        return result;
    }
}

/// The game's contiguous (living,living) @ (living,2) NumPy product uses the
/// SkylakeX small GEMM kernel. Its four-row reduction and final one/two-row
/// reduction combine the same eight lanes differently. Keep zero entries:
/// compacting the enemy list changes lane placement.
pub fn native_masked_matrix_sum(values: &[f64], row: usize) -> f64 {
    let n = values.len();
    if n < 16 || 2 * (n as i64) * (n as i64) > 1_000_000 {
        let mut serial = 0.0;
        for &value in values {
            serial += value;
        }
        return serial;
    }
    let mut lanes = [0.0f64; 8];
    for (i, &value) in values.iter().enumerate() {
        lanes[i & 7] += value;
    }
    if row < (n & !3) {
        ((lanes[0] + lanes[1]) + (lanes[2] + lanes[3])) + ((lanes[4] + lanes[5]) + (lanes[6] + lanes[7]))
    } else {
        ((lanes[0] + lanes[4]) + (lanes[2] + lanes[6])) + ((lanes[1] + lanes[5]) + (lanes[3] + lanes[7]))
    }
}

/// NumPy reduces each selected perimeter coordinate independently. Its small
/// pairwise kernel uses eight lanes, then adds the remainder.
pub fn sum_perimeter_offsets(values: &[f64]) -> f64 {
    if values.len() < 8 {
        let mut sum = -0.0;
        for &value in values {
            sum += value;
        }
        return sum;
    }
    let mut lanes = [0.0f64; 8];
    lanes.copy_from_slice(&values[..8]);
    let paired = values.len() & !7;
    for i in 8..paired {
        lanes[i & 7] += values[i];
    }
    let mut result = ((lanes[0] + lanes[1]) + (lanes[2] + lanes[3])) + ((lanes[4] + lanes[5]) + (lanes[6] + lanes[7]));
    for &value in &values[paired..] {
        result += value;
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The fast path agrees with exact rounding on many values, ties and near-ties included.
    /// `python_hypot` before `midpoint_order`: every comparison exact.
    fn hypot_reference(x: f64, y: f64) -> f64 {
        let x = x.abs();
        let y = y.abs();
        let mut result = x.hypot(y);
        if !result.is_finite() || result == 0.0 {
            return result;
        }
        let (xm, xe) = big_parts(x);
        let (ym, ye) = big_parts(y);
        let sum_exponent = (xe * 2).min(ye * 2);
        let sum = ((&xm * &xm) << ((xe * 2 - sum_exponent) as usize)) + ((&ym * &ym) << ((ye * 2 - sum_exponent) as usize));
        let compare_midpoint = |a: f64, b: f64| {
            let (am, ae) = big_parts(a);
            let (bm, be) = big_parts(b);
            let exponent = ae.min(be);
            let midpoint = (am << ((ae - exponent) as usize)) + (bm << ((be - exponent) as usize));
            compare_scaled(&sum, sum_exponent, &(&midpoint * &midpoint), (exponent - 1) * 2)
        };
        loop {
            let odd = result.to_bits() & 1 != 0;
            let previous = result.next_down();
            let next = result.next_up();
            let low = compare_midpoint(previous, result);
            if low == Ordering::Less || (low == Ordering::Equal && odd) {
                result = previous;
                continue;
            }
            if next.is_finite() {
                let high = compare_midpoint(result, next);
                if high == Ordering::Greater || (high == Ordering::Equal && odd) {
                    result = next;
                    continue;
                }
            }
            return result;
        }
    }

    #[test]
    fn python_hypot_matches_the_exact_comparisons() {
        let mut state = 12345u64;
        let mut random = || {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            state
        };
        let mut checked = 0;
        for i in 0..3_000_000u64 {
            let (r1, r2) = (random(), random());
            let unit = |r: u64| (r >> 11) as f64 / (1u64 << 53) as f64;
            let (x, y) = match i % 6 {
                // Collision and slide vectors: small and moderate lengths.
                0 => ((unit(r1) - 0.5) * 72.0, (unit(r2) - 0.5) * 72.0),
                1 => ((unit(r1) - 0.5) * 1e-3, (unit(r2) - 0.5) * 2.0),
                2 => (f64::from_bits(r1 >> 1), f64::from_bits(r2 >> 1)),
                3 => (((r1 % 4000) as f64 - 2000.0) / 8.0, ((r2 % 4000) as f64 - 2000.0) / 8.0),
                // Near a rounding midpoint: x² + y² within a few ulps of m².
                _ => {
                    let r = 1.0 + unit(r1) * 100.0;
                    let m = r + (r.next_up() - r) * 0.5;
                    let x = m * (0.3 + 0.6 * unit(r2));
                    let y = ((m - x) * (m + x)).sqrt();
                    let y = match i % 3 { 0 => y, 1 => y.next_up(), _ => y.next_down() };
                    (x, y)
                }
            };
            let (want, got) = (hypot_reference(x, y), python_hypot(x, y));
            assert!(want.to_bits() == got.to_bits() || (want.is_nan() && got.is_nan()), "hypot({x:e}, {y:e}): {want:e} != {got:e}");
            checked += 1;
        }
        assert_eq!(checked, 3_000_000);
        for (x, y) in [(3.0, 4.0), (0.0, 0.0), (0.0, 5.0), (1e-310, 1e-310), (1e300, 1e300), (f64::MAX, 1.0), (f64::INFINITY, 1.0), (f64::NAN, 1.0), (1e-200, 3e-200)] {
            let (want, got) = (hypot_reference(x, y), python_hypot(x, y));
            assert!(want.to_bits() == got.to_bits() || (want.is_nan() && got.is_nan()), "hypot({x:e}, {y:e})");
        }
    }

    #[test]
    fn python_round_fast_path_is_exact() {
        let exact = |value: f64, digits: usize| -> f64 {
            let saved = value;
            // The exact path alone: scale values out of the fast range and back.
            let (significand, exponent) = parts(saved.abs());
            let pow10 = 10u128.pow(digits as u32);
            let numerator = significand as u128 * pow10;
            if exponent >= 0 || exponent <= -120 {
                return python_round(saved, digits);
            }
            let shift = (-exponent) as u32;
            let quotient = numerator >> shift;
            let remainder = numerator & ((1u128 << shift) - 1);
            let (twice, half) = (remainder << 1, 1u128 << shift);
            let quotient = if twice > half || (twice == half && quotient & 1 == 1) { quotient + 1 } else { quotient };
            let rounded = quotient as f64 / POW10[digits];
            if saved.is_sign_negative() { -rounded } else { rounded }
        };
        let mut state = 12345u64;
        for i in 0..2_000_000u64 {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            let digits = (i % 3 + 2) as usize;
            let base = (state % 2_000_000) as f64 / 1000.0;
            let value = match i % 4 {
                0 => base,
                1 => base + 0.0005,
                2 => (state as f64 / u64::MAX as f64) * 250.0 - 50.0,
                _ => base + 0.00049999999,
            };
            assert_eq!(python_round(value, digits).to_bits(), exact(value, digits).to_bits(), "{value} {digits}");
        }
    }
}
