use crate::types::{DisplayGrade, DistanceTier, GradeLetter};

pub const TIER_ORDER: [DistanceTier; 4] = [
    DistanceTier::Urban,
    DistanceTier::Regional,
    DistanceTier::InterCity,
    DistanceTier::LongDistance,
];

pub fn tier_for_distance(km: f64) -> DistanceTier {
    if km < 20.0 {
        DistanceTier::Urban
    } else if km < 100.0 {
        DistanceTier::Regional
    } else if km <= 550.0 {
        DistanceTier::InterCity
    } else {
        DistanceTier::LongDistance
    }
}

fn tier_bounds(tier: DistanceTier) -> &'static [(f64, GradeLetter)] {
    match tier {
        DistanceTier::Urban => &[
            (4.0, GradeLetter::A),
            (7.0, GradeLetter::B),
            (10.0, GradeLetter::C),
            (15.0, GradeLetter::D),
        ],
        DistanceTier::Regional => &[
            (8.0, GradeLetter::A),
            (15.0, GradeLetter::B),
            (20.0, GradeLetter::C),
            (30.0, GradeLetter::D),
        ],
        DistanceTier::InterCity => &[
            (15.0, GradeLetter::A),
            (30.0, GradeLetter::B),
            (45.0, GradeLetter::C),
            (90.0, GradeLetter::D),
        ],
        DistanceTier::LongDistance => &[
            (30.0, GradeLetter::A),
            (60.0, GradeLetter::B),
            (90.0, GradeLetter::C),
            (180.0, GradeLetter::D),
        ],
    }
}

pub fn grade_for_h_eff(h_eff: Option<f64>, tier: DistanceTier) -> GradeLetter {
    let Some(v) = h_eff else {
        return GradeLetter::F;
    };
    if !v.is_finite() {
        return GradeLetter::F;
    }
    for &(limit, letter) in tier_bounds(tier) {
        if v <= limit + 1e-9 {
            return letter;
        }
    }
    GradeLetter::F
}

pub fn format_display_grade(grade: GradeLetter, is_247: bool, count_raw: usize) -> DisplayGrade {
    if count_raw == 0 {
        return DisplayGrade::Dash;
    }
    match (grade, is_247) {
        (GradeLetter::A, true) => DisplayGrade::AStar,
        (GradeLetter::B, true) => DisplayGrade::BStar,
        (GradeLetter::C, true) => DisplayGrade::CStar,
        (GradeLetter::D, true) => DisplayGrade::DStar,
        (GradeLetter::F, true) => DisplayGrade::FStar,
        (GradeLetter::A, false) => DisplayGrade::A,
        (GradeLetter::B, false) => DisplayGrade::B,
        (GradeLetter::C, false) => DisplayGrade::C,
        (GradeLetter::D, false) => DisplayGrade::D,
        (GradeLetter::F, false) => DisplayGrade::F,
    }
}

pub fn display_grade_rank(grade: DisplayGrade) -> u8 {
    match grade {
        DisplayGrade::AStar => 0,
        DisplayGrade::A => 1,
        DisplayGrade::BStar => 2,
        DisplayGrade::B => 3,
        DisplayGrade::CStar => 4,
        DisplayGrade::C => 5,
        DisplayGrade::DStar => 6,
        DisplayGrade::D => 7,
        DisplayGrade::FStar => 8,
        DisplayGrade::F => 9,
        DisplayGrade::Dash => 10,
    }
}

pub trait HasHEff {
    fn h_eff(&self) -> Option<f64>;
}

impl HasHEff for crate::types::OdDayEvaluation {
    fn h_eff(&self) -> Option<f64> {
        self.h_eff
    }
}

pub fn pick_worse_day<'a, T: HasHEff>(sat: &'a T, sun: &'a T) -> &'a T {
    let s_h = match sat.h_eff() {
        Some(v) if v.is_finite() => v,
        _ => f64::INFINITY,
    };
    let u_h = match sun.h_eff() {
        Some(v) if v.is_finite() => v,
        _ => f64::INFINITY,
    };
    if s_h >= u_h {
        sat
    } else {
        sun
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn display_grade_rank_is_monotonic_with_247_tiers() {
        let order = [
            DisplayGrade::AStar,
            DisplayGrade::A,
            DisplayGrade::BStar,
            DisplayGrade::B,
            DisplayGrade::CStar,
            DisplayGrade::C,
            DisplayGrade::DStar,
            DisplayGrade::D,
            DisplayGrade::FStar,
            DisplayGrade::F,
            DisplayGrade::Dash,
        ];
        for pair in order.windows(2) {
            assert!(
                display_grade_rank(pair[0]) < display_grade_rank(pair[1]),
                "{:?} should rank strictly better than {:?}",
                pair[0],
                pair[1]
            );
        }
    }
}
