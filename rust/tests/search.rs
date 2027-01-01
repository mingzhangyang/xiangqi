use std::sync::atomic::AtomicBool;
use yijing::{
    board::{Board, Move},
    search::{search, Limits, Report},
    table::Table,
};

fn run(b: &Board, depth: u8, nodes: u64) -> Report {
    search(
        b,
        &Limits {
            depth,
            nodes,
            ..Limits::default()
        },
        &Table::new(1),
        &AtomicBool::new(false),
    )
}

#[test]
fn interruption_keeps_completed_iteration_and_caller_board() {
    let b = Board::start();
    let complete = run(&b, 2, 0);
    let partial = run(&b, 5, complete.nodes + 10);
    assert_eq!(partial.nodes, complete.nodes + 10);
    assert_eq!(partial.depth, 2);
    assert_eq!(partial.score, complete.score);
    assert_eq!(partial.pv, complete.pv);
    assert_eq!(partial.best, complete.best);
    let stopped = search(
        &b,
        &Limits::default(),
        &Table::new(0),
        &AtomicBool::new(true),
    );
    assert_eq!((stopped.depth, stopped.nodes), (0, 0));
    let mut position = b.clone();
    let mut list = vec![];
    position.generate(&mut list, false);
    assert!(list.contains(&stopped.best.unwrap()));
    for m in complete.pv {
        position.generate(&mut list, false);
        assert!(list.contains(&m));
        position.make(m);
    }
    assert_eq!(b, Board::start());
}

#[test]
fn stalemate_and_checkmate_lose_even_at_the_horizon() {
    for fen in [
        "4k4/8R/9/9/9/9/9/9/9/3K5 w",
        "2b1k4/R8/9/8R/6n2/9/3p5/9/9/3K5 w",
    ] {
        let mut b = Board::from_fen(fen).unwrap();
        let r = run(&b, 1, 0);
        assert_eq!(r.score, 99_999);
        b.make(r.best.unwrap());
        let terminal = run(&b, 2, 0);
        assert_eq!(terminal.best, None);
        assert_eq!(terminal.score, -100_000);
    }
}

#[test]
fn cache_preserves_a_forced_mate_and_a_legal_first_move() {
    let b = Board::from_fen("2b1k1b2/9/9/7N1/R8/6P1R/3p5/9/9/3K5 w").unwrap();
    let table = Table::new(1);
    let stop = AtomicBool::new(false);
    let limits = Limits {
        depth: 3,
        ..Default::default()
    };
    let plain = search(&b, &limits, &Table::new(0), &stop);
    assert_eq!(plain.score, 99_997);
    for _ in 0..2 {
        let cached = search(&b, &limits, &table, &stop);
        assert_eq!(cached.score, plain.score);
        assert_eq!(cached.best, plain.best);
        assert_eq!(cached.best, cached.pv.first().copied());
    }
}

#[test]
fn a_forced_third_occurrence_is_a_draw() {
    let b = Board::from_fen("3Rka3/6c2/4b3b/9/6p2/6P2/5r3/4B4/4A4/2BK5 b").unwrap();
    let mut child = b.clone();
    let only = Move::parse("e9e8").unwrap();
    let mut moves = vec![];
    child.generate(&mut moves, false);
    assert_eq!(moves, [only]);
    child.make(only);
    let h = child.hash;
    let limits = Limits {
        depth: 3,
        previous: vec![h, h],
        ..Default::default()
    };
    let r = search(&b, &limits, &Table::new(1), &AtomicBool::new(false));
    assert_eq!(r.best, Some(only));
    assert_eq!(r.score, 0);
    assert_eq!(r.nodes, 3);
}

#[test]
fn mate_guard_does_not_play_past_a_draw() {
    // Game from phase5-fairy-validation. Without repetition every defense
    // loses immediately, including e8f6 d8d3. Replay a cycle to its penultimate ply.
    let mut b = Board::from_fen("r1bakab2/1CNR5/6n2/p1p1pn2p/6p2/9/5c2P/3C5/9/2BAKAB2 w").unwrap();
    let mut previous = vec![];
    let mut moves = vec![];
    for token in ["b8a8", "f6e8", "a8b8", "e8f6", "b8a8", "f6e8", "a8b8"] {
        let m = Move::parse(token).unwrap();
        b.generate(&mut moves, false);
        assert!(moves.contains(&m));
        previous.push(b.hash);
        b.make(m);
    }
    assert_eq!(run(&b, 2, 0).score, -99_998);
    let limits = Limits {
        depth: 2,
        previous,
        ..Default::default()
    };
    let result = search(&b, &limits, &Table::new(1), &AtomicBool::new(false));
    assert_eq!(result.best, Move::parse("e8f6"));
    assert_eq!(result.score, 0);
}
