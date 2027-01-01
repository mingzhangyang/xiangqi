//! One fresh TT per sample. The clock includes allocation and helper startup.
use std::{sync::atomic::AtomicBool, time::Instant};
use yijing::{
    board::Board,
    search::{Eval, Limits},
    smp::parallel,
    table::Table,
};

fn main() {
    for line in std::env::args().skip(1) {
        let mut input = line.splitn(5, ' ');
        let threads = input.next().unwrap().parse::<usize>().unwrap();
        let limits = Limits {
            eval: Eval::from_code(input.next().unwrap().parse().unwrap()).unwrap(),
            depth: input.next().unwrap().parse().unwrap(),
            time_ms: input.next().unwrap().parse().unwrap(),
            ..Default::default()
        };
        let board = Board::from_fen(input.next().unwrap()).unwrap();
        let start = Instant::now();
        let r = parallel(
            &board,
            &limits,
            &Table::new(4),
            &AtomicBool::new(false),
            threads,
        );
        let ms = start.elapsed().as_secs_f64() * 1000.;
        let rss = std::fs::read_to_string("/proc/self/status")
            .ok()
            .and_then(|s| {
                s.lines()
                    .find(|l| l.starts_with("VmHWM:"))?
                    .split_whitespace()
                    .nth(1)?
                    .parse::<usize>()
                    .ok()
            })
            .unwrap_or(0);
        println!(
            "{} {} {} {} {} {}",
            r.best.unwrap(),
            r.score,
            r.depth,
            r.nodes,
            ms,
            rss
        );
    }
}
