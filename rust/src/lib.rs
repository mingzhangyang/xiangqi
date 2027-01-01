pub mod board;
pub mod search;
pub mod table;

#[cfg(target_arch = "wasm32")]
mod wasm;
#[cfg(target_arch = "wasm32")]
use wasm::now_ms;

#[cfg(not(target_arch = "wasm32"))]
fn now_ms() -> f64 {
    use std::{sync::OnceLock, time::Instant};
    static START: OnceLock<Instant> = OnceLock::new();
    START.get_or_init(Instant::now).elapsed().as_secs_f64() * 1000.
}

pub mod eval;

#[cfg(not(target_arch = "wasm32"))]
pub mod smp;
