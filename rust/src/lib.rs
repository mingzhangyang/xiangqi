pub mod board;
pub mod search;
pub mod table;

fn now_ms() -> f64 {
    use std::{sync::OnceLock, time::Instant};
    static START: OnceLock<Instant> = OnceLock::new();
    START.get_or_init(Instant::now).elapsed().as_secs_f64() * 1000.
}

// Material-only baseline to isolate the search before the evaluation port.
mod eval {
    use crate::board::{Board, Move};

    pub struct Accumulator;
    impl Accumulator {
        pub fn new(_: &Board) -> Self {
            Self
        }
        pub fn child(&self, _: &Board, _: Move) -> Self {
            Self
        }
    }
    pub fn probe(_: &Board) -> Option<i32> {
        None
    }
    pub fn evaluate(b: &Board, _: Option<&Accumulator>) -> i32 {
        b.cells
            .iter()
            .map(|p| {
                [0, 10000, 115, 120, 310, 645, 330, 70][p.unsigned_abs() as usize]
                    * i32::from(p.signum() * b.side)
            })
            .sum()
    }
}
