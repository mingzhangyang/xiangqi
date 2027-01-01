//! One synchronous instance per Web Worker. Board 0 is current, followed
//! by the previous boards in chronological order. No WASI or JS glue.
use crate::{
    board::Board,
    search::{search, Eval, Limits},
    table::Table,
};
use std::{cell::RefCell, sync::atomic::AtomicBool};

#[link(wasm_import_module = "env")]
extern "C" {
    fn clock() -> f64;
}

pub(crate) fn now_ms() -> f64 {
    // SAFETY: the host provides a parameterless monotonic performance.now.
    unsafe { clock() }
}

thread_local! {
    static INPUT: RefCell<[[i8;90];11]> = const { RefCell::new([[0;90];11]) };
    static OUTPUT: RefCell<[i32;4]> = const { RefCell::new([0;4]) };
}

#[no_mangle]
pub extern "C" fn input() -> *mut i8 {
    INPUT.with(|x| x.as_ptr().cast())
}

#[no_mangle]
pub extern "C" fn analyze(side: i32, count: usize, depth: u32, ms: u32, mode: u32) -> *const i32 {
    if !matches!(side, -1 | 1) || count > 10 || !(1..=64).contains(&depth) {
        return std::ptr::null();
    }
    let Some(eval) = Eval::from_code(mode) else {
        return std::ptr::null();
    };
    let boards = INPUT.with(|x| *x.borrow());
    for cells in &boards[..=count] {
        if cells.iter().any(|p| !(-7..=7).contains(p))
            || [-1, 1]
                .iter()
                .any(|k| cells.iter().filter(|&p| p == k).count() != 1)
        {
            return std::ptr::null();
        }
    }
    let side = side as i8;
    let board = Board::new(boards[0], side);
    let previous = (0..count)
        .map(|i| {
            Board::new(
                boards[i + 1],
                if (count - i) % 2 == 0 { side } else { -side },
            )
            .hash
        })
        .collect();
    let limits = Limits {
        depth: depth as u8,
        time_ms: ms.into(),
        eval,
        previous,
        ..Default::default()
    };
    let r = search(&board, &limits, &Table::new(4), &AtomicBool::new(false));
    OUTPUT.with(|x| {
        *x.borrow_mut() = [
            r.best
                .map_or(-1, |m| i32::from(m.from) * 90 + i32::from(m.to)),
            r.score,
            r.depth.into(),
            r.nodes.min(i32::MAX as u64) as i32,
        ];
        x.as_ptr().cast()
    })
}
