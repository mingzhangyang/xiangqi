use std::sync::atomic::AtomicBool;
use yijing::{
    board::{Board, H, P},
    eval::probe,
    search::{search, Limits},
    table::Table,
};

#[test]
fn preserves_all_solved_outcomes_and_distances() {
    let palace = [3, 4, 5, 12, 13, 14, 21, 22, 23];
    let mut count = 0;
    let mut moves = Vec::new();
    let table = Table::new(0);
    for black in palace {
        for red in palace.map(|i| i + 63) {
            for a in 0..90 {
                if a == red || a == black {
                    continue;
                }
                for p in H..=P {
                    let mut cells = [0; 90];
                    cells[black] = -1;
                    cells[red] = 1;
                    cells[a] = p;
                    for side in [-1, 1] {
                        let mut b = Board::new(cells, side);
                        let Some(value) = probe(&b) else {
                            continue;
                        };
                        b.generate(&mut moves, false);
                        if moves.len() < 2 {
                            continue;
                        }
                        let r = search(&b, &Limits::default(), &table, &AtomicBool::new(false));
                        assert_eq!(r.score, value, "{}", b.fen());
                        let m = r.best.unwrap();
                        assert!(moves.contains(&m));
                        b.make(m);
                        assert_eq!(probe(&b), Some(-value - value.signum()), "{}", b.fen());
                        count += 1;
                    }
                }
            }
        }
    }
    assert_eq!(count, 28647);
}
