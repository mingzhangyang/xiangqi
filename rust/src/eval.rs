//! Shared line scan for the 1.0 and reference (0.9) classical profiles.
//! All public scores favor the mover.
use crate::board::Board;
mod endgame;
mod nnue;
pub use endgame::probe;
pub use nnue::Accumulator;

use crate::board::{
    A as ADVISOR, C as CANNON, E as ELEPHANT, H as HORSE, K as KING, P as PAWN, R as ROOK,
};

// Piece-square values include the palace safety term. Normalize to Red.
const fn square_value(p: i8, square: usize) -> i16 {
    let rank = if p > 0 { square / 9 } else { 9 - square / 9 } as i16;
    let flank = (square % 9) as i16 - 4;
    let flank = flank.abs();
    let center = 4 - flank;
    let advance = 9 - rank;
    let base = [0, 10000, 115, 120, 310, 645, 330, 70][p.unsigned_abs() as usize];
    let positional = match p.abs() {
        KING => -advance * 12 - flank * 4,
        ADVISOR if rank == 8 && flank == 0 => 5,
        ELEPHANT if rank == 7 && flank == 0 => 4,
        HORSE => {
            let attack = if rank <= 3 && flank <= 3 {
                16 - 3 * (flank + (rank - 1).abs())
            } else {
                0
            };
            let development = if advance == 0 {
                -14
            } else if advance > 5 {
                30
            } else {
                advance * 6
            };
            center * 6 + development + attack
        }
        ROOK => center * 3 + if advance > 3 { 18 } else { advance * 6 },
        CANNON => center * 4,
        PAWN if advance < 5 => advance * 4,
        PAWN => {
            let attack = if rank <= 2 && flank <= 2 {
                if rank == 1 {
                    14
                } else {
                    6
                }
            } else {
                0
            };
            68 + center * 10 + attack - if rank == 0 { 40 } else { 0 }
        }
        _ => 0,
    };
    (base + positional) * p.signum() as i16
}

// 0.9 often collects wing pawns with its cannon while leaving a rook
// in the corner. Value open lines, developed horses and pressure near the
// palace. Pawns gain most of their value on reaching the enemy palace,
// not on the first step across the river.
const fn development(p: i8, square: usize) -> i16 {
    let row = square / 9;
    let advance = if p > 0 { 9 - row } else { row };
    let center = 4 - (square as i16 % 9 - 4).abs();
    let value = match p.abs() {
        ROOK => {
            let rank = [0, 8, 10, 10, 15, 20, 29, 32, 28, 20][advance];
            let corner = if advance == 0 && center == 0 { 32 } else { 0 };
            698 + rank + 3 * center - corner
        }
        HORSE => {
            let rank = [-18, 0, 11, 15, 23, 32, 46, 48, 38, 5][advance];
            let palace = if advance >= 6 && advance <= 8 && center >= 2 {
                16
            } else {
                0
            };
            318 + rank + 8 * center + palace
        }
        CANNON => 338 + 4 * center + [0, 6, 8, 2, 0, -4, -7, -9, -5, 2][advance],
        PAWN if advance < 5 => 32 + center * 6 + if advance == 4 { 4 } else { 0 },
        PAWN => {
            let rank = [67, 76, 88, 97, 39][advance - 5];
            let palace = if advance >= 7 && advance <= 8 && center >= 3 {
                38
            } else {
                0
            };
            rank + 9 * center + palace
        }
        _ => return square_value(p, square),
    };
    value * p.signum() as i16
}

const fn squares(modern: bool) -> [[i16; 15]; 90] {
    let mut t = [[0; 15]; 90];
    let mut i = 0;
    while i < 90 {
        let mut j = 0;
        while j < 15 {
            let piece = j as i8 - 7;
            t[i][j] = if modern {
                development(piece, i)
            } else {
                square_value(piece, i)
            };
            j += 1;
        }
        i += 1;
    }
    t
}

static SQUARE: [[i16; 15]; 90] = squares(false);
static DEVELOPED: [[i16; 15]; 90] = squares(true);

// Signed reward for one direction, including geometric recaptures.
const fn relation(p: i8, q: i8, screens: usize) -> i8 {
    let attacker = p.abs();
    if q == 0 || (attacker != ROOK && attacker != CANNON) {
        return 0;
    }
    let victim = q.abs();
    let value = if victim == KING && p * q < 0 {
        if attacker == ROOK {
            [28, 10, 0][screens]
        } else {
            [14, 26, 8][screens]
        }
    } else if screens != (attacker == CANNON) as usize {
        0
    } else if matches!(victim, ROOK | HORSE | CANNON) {
        if p * q < 0 && victim == ROOK {
            10
        } else {
            6
        }
    } else if p * q < 0 {
        2
    } else {
        0
    };
    p.signum() * value
}

// One rank/file pass accounts for both directions of every interaction.
static PAIRS: [[[i8; 15]; 3]; 15] = {
    let mut t = [[[0; 15]; 3]; 15];
    let mut a = 0;
    while a < 15 {
        let mut s = 0;
        while s < 3 {
            let mut b = 0;
            while b < 15 {
                let (p, q) = (a as i8 - 7, b as i8 - 7);
                t[a][s][b] = relation(p, q, s) + relation(q, p, s);
                b += 1;
            }
            s += 1;
        }
        a += 1;
    }
    t
};

#[derive(Clone, Copy)]
struct Line {
    previous: [usize; 3],
    next: usize,
    reach: i32,
}

impl Line {
    const EMPTY: Self = Self {
        previous: [7; 3],
        next: 0,
        reach: 0,
    };

    #[inline(always)]
    fn push(&mut self, pos: usize, id: usize, reach: i32) -> i32 {
        let [a, b, c] = self.previous;
        let pairs = &PAIRS[id];
        let value = (pos - self.next) as i32 * (self.reach + reach)
            + i32::from(pairs[0][a])
            + i32::from(pairs[1][b])
            + i32::from(pairs[2][c]);
        self.previous = [id, a, b];
        self.next = pos + 1;
        self.reach = reach;
        value
    }

    fn finish(self, end: usize) -> i32 {
        (end - self.next) as i32 * self.reach
    }
}

#[inline]
fn blocked(cells: &[i8; 90], i: usize, file: usize, rank: usize) -> i32 {
    let horizontal =
        i32::from(file >= 2 && cells[i - 1] != 0) + i32::from(file <= 6 && cells[i + 1] != 0);
    let vertical =
        i32::from(rank >= 2 && cells[i - 9] != 0) + i32::from(rank <= 7 && cells[i + 9] != 0);
    horizontal * (1 + i32::from(rank > 0 && rank < 9))
        + vertical * (1 + i32::from(file > 0 && file < 8))
}

/// Reference evaluator for differential checks and the original NNUE.
pub fn evaluate(b: &Board, acc: Option<&Accumulator>) -> i32 {
    (score_red::<false>(b) + acc.map_or(0, Accumulator::red_score)) * i32::from(b.side)
}

pub fn classical(b: &Board) -> i32 {
    score_red::<true>(b) * i32::from(b.side)
}

fn score_red<const MODERN: bool>(b: &Board) -> i32 {
    let squares = if MODERN { &DEVELOPED } else { &SQUARE };
    let mut score = 0;
    let mut balance = 0;
    let mut files = [Line::EMPTY; 9];
    for (y, row) in b.cells.chunks_exact(9).enumerate() {
        let mut rank = Line::EMPTY;
        for (x, &piece) in row.iter().enumerate() {
            if piece == 0 {
                continue;
            }
            let i = y * 9 + x;
            let id = (piece + 7) as usize;
            let sign = i32::from(piece.signum());
            let reach = match piece.abs() {
                ROOK if MODERN => 5 * sign,
                CANNON if MODERN => sign,
                ROOK => 2 * sign,
                _ => 0,
            };
            score += rank.push(x, id, reach) + files[x].push(y, id, reach);
            score += i32::from(squares[i][id]);
            match piece.abs() {
                HORSE => {
                    score -= sign * 5 * blocked(&b.cells, i, x, y);
                    balance += sign;
                }
                CANNON => balance -= sign,
                PAWN if (piece > 0) == (y < 5) && x < 8 && row[x + 1] == piece => {
                    score += sign * 14
                }
                _ => {}
            }
        }
        score += rank.finish(9);
    }
    for file in files {
        score += file.finish(10);
    }
    score += balance * (20 - i32::from(b.pieces)).max(0);
    score
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn start_and_siblings() {
        let mut b = Board::start();
        let acc = Accumulator::new(&b);
        assert_eq!(evaluate(&b, None), 0);
        assert_eq!(evaluate(&b, Some(&acc)), 0);
        let mut moves = Vec::new();
        b.generate(&mut moves, false);
        for m in moves {
            let child = acc.child(&b, m);
            let undo = b.make(m);
            assert_eq!(child, Accumulator::new(&b));
            b.unmake(m, undo);
            assert_eq!(acc, Accumulator::new(&b));
        }
    }
}
