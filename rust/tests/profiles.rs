use std::sync::atomic::AtomicBool;
use yijing::{
    board::{Board, Move},
    eval::{classical, evaluate, Accumulator},
    search::{search, Eval, Limits},
    table::Table,
};

fn scores(b: &Board) -> [i32; 4] {
    [
        classical(b),
        evaluate(b, None),
        evaluate(b, Some(&Accumulator::new(b))),
        evaluate(b, Some(&Accumulator::deep(b))),
    ]
}

#[test]
fn evaluation_respects_turn_reflection_and_color_rotation() {
    for mut b in [
        Board::start(),
        Board::from_fen("r1bakab2/1CNR5/6n2/p1p1pn2p/6p2/9/5c2P/3C5/9/2BAKAB2 w").unwrap(),
        Board::from_fen("3Rka3/6c2/4b3b/9/6p2/6P2/5r3/4B4/4A4/2BK5 b").unwrap(),
    ] {
        let mut legal = Vec::new();
        b.generate(&mut legal, false);
        for m in legal {
            let undo = b.make(m);
            let values = scores(&b);
            let mut mirrored = b.cells;
            for rank in mirrored.chunks_exact_mut(9) {
                rank.reverse();
            }
            assert_eq!(values, scores(&Board::new(mirrored, b.side)));
            let mut rotated = b.cells.map(|p| -p);
            rotated.reverse();
            assert_eq!(values, scores(&Board::new(rotated, -b.side)));
            b.null_move();
            assert_eq!(values.map(|v| -v), scores(&b));
            b.null_move();
            b.unmake(m, undo);
        }
    }
}

#[test]
fn switching_profiles_cannot_reuse_another_evaluators_bounds() {
    let b = Board::start();
    let shared = Table::new(4);
    let stop = AtomicBool::new(false);
    for eval in [Eval::Classic, Eval::Legacy, Eval::Nnue, Eval::Deep] {
        let limits = Limits {
            depth: 3,
            eval,
            ..Default::default()
        };
        let warm = search(&b, &limits, &shared, &stop);
        let cold = search(&b, &limits, &Table::new(4), &stop);
        assert_eq!((warm.best, warm.score), (cold.best, cold.score), "{eval:?}");
    }
}

#[test]
fn modern_classical_rewards_development_and_discounts_wing_pawns() {
    let mut b = Board::start();
    assert_eq!(classical(&b), 0);
    b.make(Move::parse("a0a1").unwrap());
    // Black to move, so more credit for Red's rook decreases the score.
    assert!(classical(&b) < evaluate(&b, None));
    let wing = Board::from_fen("4k4/9/9/9/9/9/P8/9/9/3K5 w").unwrap();
    let center = Board::from_fen("4k4/9/9/9/9/9/4P4/9/9/3K5 w").unwrap();
    assert!(classical(&wing) < classical(&center));
    assert!(classical(&wing) < evaluate(&wing, None));
}
