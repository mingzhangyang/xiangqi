//! Lazy SMP. Helpers run independent iterative deepening with different
//! root ordering. Only TT entries are exchanged. The principal worker owns
//! the time decision, completed depth, score and PV. Nodes count all work.
use crate::{
    board::Board,
    search::{search, Limits, Report},
    table::Table,
};
use std::{
    sync::atomic::{AtomicBool, Ordering},
    thread,
};

/// Use a fresh cancellation flag per job. This also signals the helpers
/// when the main worker finishes. An exact node budget uses one worker.
pub fn parallel(
    b: &Board,
    limits: &Limits,
    table: &Table,
    stop: &AtomicBool,
    threads: usize,
) -> Report {
    if threads <= 1 || limits.nodes != 0 {
        return search(b, limits, table, stop);
    }
    thread::scope(|scope| {
        let mut helpers = Vec::new();
        for worker in 1..threads.min(32) {
            let mut helper = limits.clone();
            helper.worker = worker;
            // Run past the nominal depth if a helper finishes first.
            helper.depth = helper.depth.saturating_add(1);
            if let Ok(handle) = thread::Builder::new()
                .spawn_scoped(scope, move || search(b, &helper, table, stop).nodes)
            {
                helpers.push(handle);
            }
        }
        let mut result = search(b, limits, table, stop);
        stop.store(true, Ordering::Relaxed);
        for handle in helpers {
            result.nodes += handle.join().expect("helper failed");
        }
        result
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn workers_respect_legal_pv_and_global_budget() {
        let mut b = Board::start();
        let tt = Table::new(1);
        let mut limits = Limits {
            depth: 3,
            ..Default::default()
        };
        let signal = AtomicBool::new(false);
        let r = parallel(&b, &limits, &tt, &signal, 3);
        assert_eq!(r.depth, 3);
        assert!(signal.load(Ordering::Relaxed));
        assert_eq!(r.best, r.pv.first().copied());
        let mut moves = Vec::new();
        for m in r.pv {
            b.generate(&mut moves, false);
            assert!(moves.contains(&m));
            b.make(m);
        }
        limits.nodes = 23;
        assert_eq!(
            parallel(&Board::start(), &limits, &tt, &AtomicBool::new(false), 3).nodes,
            23
        );
    }
}
