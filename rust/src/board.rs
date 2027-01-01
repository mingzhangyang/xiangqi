//! 9 × 10 board with the same orientation, piece codes and move order as engine/rules.ts.
//! Positive pieces are red. Square 0 is a9 and square 89 is i0.
use std::{fmt, sync::OnceLock};

pub const K: i8 = 1;
pub const A: i8 = 2;
pub const E: i8 = 3;
pub const H: i8 = 4;
pub const R: i8 = 5;
pub const C: i8 = 6;
pub const P: i8 = 7;
const PIECES: &[u8; 8] = b" kabnrcp";
const START: &str = "rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w";

#[derive(Clone, Copy, Default, Debug, PartialEq, Eq, Hash)]
pub struct Move {
    pub from: u8,
    pub to: u8,
}

impl Move {
    pub fn parse(s: &str) -> Option<Self> {
        match *s.as_bytes() {
            [a @ b'a'..=b'i', b @ b'0'..=b'9', c @ b'a'..=b'i', d @ b'0'..=b'9']
                if (a, b) != (c, d) =>
            {
                Some(Self {
                    from: a - b'a' + 9 * (b'9' - b),
                    to: c - b'a' + 9 * (b'9' - d),
                })
            }
            _ => None,
        }
    }
}

impl fmt::Display for Move {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        for sq in [self.from, self.to] {
            write!(f, "{}{}", (b'a' + sq % 9) as char, 9 - sq / 9)?;
        }
        Ok(())
    }
}

// Fixed-seed Zobrist keys. The extra key represents Black to move.
const TURN: usize = 15 * 90;
static KEYS: [u64; TURN + 1] = {
    let mut seed = 0x5949_4a49_4e47_0009_u64;
    let mut keys = [0; TURN + 1];
    let mut i = 0;
    while i <= TURN {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        if i / 90 != 7 {
            keys[i] = seed
        }
        i += 1;
    }
    keys
};

fn key(piece: i8, sq: usize) -> u64 {
    KEYS[(piece + 7) as usize * 90 + sq]
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Board {
    pub cells: [i8; 90],
    pub side: i8,
    pub pieces: u8,
    /// Includes the side to move. Change the board only via make, unmake and null_move.
    pub hash: u64,
    kings: [u8; 2],
}

#[derive(Clone, Copy, Debug)]
pub struct Undo {
    pub captured: i8,
    hash: u64,
}

impl Board {
    pub fn start() -> Self {
        Self::from_fen(START).unwrap()
    }

    pub fn from_fen(s: &str) -> Result<Self, String> {
        let mut fields = s.split_whitespace();
        let mut rows = fields.next().ok_or("Missing position")?.split('/');
        let side = match fields.next() {
            Some("w" | "r") => 1,
            Some("b") => -1,
            _ => return Err("Expected side w/r/b".into()),
        };
        let mut cells = [0; 90];
        for row in cells.chunks_mut(9) {
            let mut x = 0;
            for c in rows.next().ok_or("Missing rank")?.bytes() {
                if (b'1'..=b'9').contains(&c) {
                    x += (c - b'0') as usize;
                } else {
                    let p = match c.to_ascii_lowercase() {
                        b'h' => H,
                        b'e' => E,
                        t => PIECES.iter().position(|&v| v == t).ok_or("Unknown piece")? as i8,
                    };
                    *row.get_mut(x).ok_or("Too many files")? =
                        if c.is_ascii_uppercase() { p } else { -p };
                    x += 1;
                }
            }
            if x != 9 {
                return Err("Expected nine files".into());
            }
        }
        if rows.next().is_some() {
            return Err("Too many ranks".into());
        }
        for k in [K, -K] {
            if cells.iter().filter(|&&p| p == k).count() != 1 {
                return Err("Expected one general per side".into());
            }
        }
        Ok(Self::new(cells, side))
    }

    pub fn fen(&self) -> String {
        let mut s = String::with_capacity(80);
        for (y, row) in self.cells.chunks(9).enumerate() {
            if y != 0 {
                s.push('/');
            }
            let mut spaces = 0;
            for &p in row {
                if p == 0 {
                    spaces += 1;
                    continue;
                }
                if spaces > 0 {
                    s.push((b'0' + spaces) as char);
                    spaces = 0;
                }
                let c = PIECES[p.unsigned_abs() as usize] as char;
                s.push(if p > 0 { c.to_ascii_uppercase() } else { c });
            }
            if spaces > 0 {
                s.push((b'0' + spaces) as char);
            }
        }
        s.push_str(if self.side > 0 { " w" } else { " b" });
        s
    }

    /// Construct from validated signed piece codes (-7..=7) and side (+1 or -1).
    pub fn new(cells: [i8; 90], side: i8) -> Self {
        debug_assert!(matches!(side, 1 | -1));
        let mut kings = [90; 2];
        let mut pieces = 0;
        let mut hash = if side < 0 { KEYS[TURN] } else { 0 };
        for (i, &p) in cells.iter().enumerate() {
            hash ^= key(p, i);
            pieces += u8::from(p != 0);
            if p.abs() == K {
                kings[(p < 0) as usize] = i as u8;
            }
        }
        Self {
            cells,
            side,
            hash,
            kings,
            pieces,
        }
    }

    #[inline]
    pub fn null_move(&mut self) {
        self.side = -self.side;
        self.hash ^= KEYS[TURN];
    }

    /// Apply a generated legal move. The undo record belongs to this exact ply.
    #[inline]
    pub fn make(&mut self, m: Move) -> Undo {
        let (f, t) = (m.from as usize, m.to as usize);
        let piece = self.cells[f];
        let captured = self.cells[t];
        debug_assert!(piece * self.side > 0 && captured * self.side <= 0 && captured.abs() != K);
        let undo = Undo {
            captured,
            hash: self.hash,
        };
        self.cells[f] = 0;
        self.pieces -= u8::from(captured != 0);
        self.cells[t] = piece;
        if piece.abs() == K {
            self.kings[(piece < 0) as usize] = m.to;
        }
        self.hash ^= key(piece, f) ^ key(piece, t) ^ key(captured, t);
        self.null_move();
        undo
    }

    #[inline]
    pub fn unmake(&mut self, m: Move, undo: Undo) {
        let piece = self.cells[m.to as usize];
        self.cells[m.from as usize] = piece;
        self.cells[m.to as usize] = undo.captured;
        self.pieces += u8::from(undo.captured != 0);
        if piece.abs() == K {
            self.kings[(piece < 0) as usize] = m.from;
        }
        self.side = -self.side;
        self.hash = undo.hash;
    }
}

// Geometry is shared by all boards and threads. A step's block is the horse
// leg or elephant eye. The reverse index supports target-only exchanges.
#[derive(Default)]
struct Geometry {
    rays: [Vec<u8>; 4],
    steps: [Vec<(u8, Option<u8>)>; 15],
    incoming: Vec<(u8, i8, Option<u8>)>,
    knights: Vec<(u8, u8)>,
    sensitive: u128,
}

fn geometry() -> &'static [Geometry] {
    static TABLE: OnceLock<Vec<Geometry>> = OnceLock::new();
    TABLE.get_or_init(|| {
        let mut table: Vec<Geometry> = (0..90).map(|_| Geometry::default()).collect();
        let dirs = [(1, 0), (-1, 0), (0, 1), (0, -1)];
        let diag = [(1, 1), (1, -1), (-1, 1), (-1, -1)];
        let horse = [
            (1, 2),
            (-1, 2),
            (1, -2),
            (-1, -2),
            (2, 1),
            (2, -1),
            (-2, 1),
            (-2, -1),
        ];
        for from in 0u8..90 {
            let sq = &mut table[from as usize];
            let (x, y) = ((from % 9) as i8, (from / 9) as i8);
            let offset = |dx: i8, dy: i8| {
                let (a, b) = (x + dx, y + dy);
                ((0..9).contains(&a) && (0..10).contains(&b)).then(|| (a + b * 9) as u8)
            };
            sq.sensitive = 1 << from;
            for (ray, (dx, dy)) in sq.rays.iter_mut().zip(dirs) {
                let mut n = 1;
                while let Some(to) = offset(n * dx, n * dy) {
                    ray.push(to);
                    sq.sensitive |= 1 << to;
                    n += 1;
                }
            }
            let mut step = |p: i8, dx, dy, block| {
                if let Some(to) = offset(dx, dy) {
                    sq.steps[(p + 7) as usize].push((to, block));
                }
            };
            for s in [1, -1] {
                for (p, directions) in [(K, dirs), (A, diag)] {
                    for (dx, dy) in directions {
                        if (x + dx - 4).abs() <= 1
                            && (y + dy - if s > 0 { 8 } else { 1 }).abs() <= 1
                        {
                            step(p * s, dx, dy, None);
                        }
                    }
                }
                let home = |r: i8| (r >= 5) == (s > 0);
                for (dx, dy) in diag {
                    if home(y + 2 * dy) {
                        step(E * s, dx * 2, dy * 2, offset(dx, dy));
                    }
                }
                step(P * s, 0, -s, None);
                if !home(y) {
                    step(P * s, 1, 0, None);
                    step(P * s, -1, 0, None);
                }
            }
            for (dx, dy) in horse {
                if let Some(to) = offset(dx, dy) {
                    let leg = offset(dx - dx / 2, dy - dy / 2).unwrap();
                    sq.knights.push((to, leg));
                    sq.sensitive |= 1 << leg;
                    for s in [1, -1] {
                        step(H * s, dx, dy, offset(dx / 2, dy / 2));
                    }
                }
            }
        }
        for from in 0u8..90 {
            for p in -7i8..=7 {
                for i in 0..table[from as usize].steps[(p + 7) as usize].len() {
                    let (to, block) = table[from as usize].steps[(p + 7) as usize][i];
                    table[to as usize].incoming.push((from, p, block));
                }
            }
        }
        table
    })
}

fn attacked(cells: &[i8; 90], side: i8, king: u8, table: &[Geometry]) -> bool {
    let sq = &table[king as usize];
    for (d, ray) in sq.rays.iter().enumerate() {
        let mut screen = false;
        for &i in ray {
            let p = -side * cells[i as usize];
            if p == 0 {
                continue;
            }
            if screen {
                if p == C {
                    return true;
                }
                break;
            }
            if p == R || (p == K && d >= 2) {
                return true;
            }
            screen = true;
        }
    }
    let pawn = -side * P;
    let k = king as usize;
    if cells.get((king as i8 - side * 9) as usize) == Some(&pawn)
        || (!k.is_multiple_of(9) && cells[k - 1] == pawn)
        || (k % 9 < 8 && cells[k + 1] == pawn)
    {
        return true;
    }
    sq.knights
        .iter()
        .any(|&(from, leg)| cells[from as usize] == -side * H && cells[leg as usize] == 0)
}

impl Board {
    pub fn king(&self, side: i8) -> Option<u8> {
        let sq = self.kings[(side < 0) as usize];
        (sq < 90).then_some(sq)
    }

    pub fn in_check(&self, side: i8) -> bool {
        self.king(side)
            .is_none_or(|k| attacked(&self.cells, side, k, geometry()))
    }

    /// Fill out with pseudo-legal captures onto an enemy piece for SEE.
    /// Callers must still reject captures that expose their own general.
    pub fn capture_sources(&self, to: u8, out: &mut Vec<Move>) {
        out.clear();
        if self.cells[to as usize] * self.side >= -K {
            return;
        }
        let sq = &geometry()[to as usize];
        for &(from, p, block) in &sq.incoming {
            if p * self.side > 0
                && self.cells[from as usize] == p
                && block.is_none_or(|i| self.cells[i as usize] == 0)
            {
                out.push(Move { from, to });
            }
        }
        for ray in &sq.rays {
            let mut screen = false;
            for &from in ray {
                let p = self.cells[from as usize] * self.side;
                if p == 0 {
                    continue;
                }
                if p == if screen { C } else { R } {
                    out.push(Move { from, to });
                }
                if screen {
                    break;
                }
                screen = true;
            }
        }
    }

    pub fn generate(&mut self, out: &mut Vec<Move>, captures_only: bool) {
        out.clear();
        self.visit(captures_only, |m| {
            out.push(m);
            false
        });
    }

    /// A stalemated side loses even when its general is not in check.
    pub fn has_move(&mut self) -> bool {
        self.visit(false, |_| true)
    }

    fn visit(&mut self, captures_only: bool, mut stop: impl FnMut(Move) -> bool) -> bool {
        let side = self.side;
        let Some(king) = self.king(side) else {
            return false;
        };
        let table = geometry();
        let cells = &mut self.cells;
        // When safe, only moving the general, uncovering a ray or horse
        // leg, or inserting a new cannon screen can expose the general.
        let sensitive = if attacked(cells, side, king, table) {
            u128::MAX
        } else {
            table[king as usize].sensitive
        };
        let mut add = |cells: &mut [i8; 90], from: u8, to: u8| {
            let (f, t) = (from as usize, to as usize);
            let old = cells[t];
            if old * side > 0 || old == -side * K || (captures_only && old == 0) {
                return false;
            }
            if sensitive & (1 << from) != 0 || (old == 0 && sensitive & (1 << to) != 0) {
                cells[t] = cells[f];
                cells[f] = 0;
                let unsafe_move =
                    attacked(cells, side, if king == from { to } else { king }, table);
                cells[f] = cells[t];
                cells[t] = old;
                if unsafe_move {
                    return false;
                }
            }
            stop(Move { from, to })
        };
        for from in 0u8..90 {
            let p = cells[from as usize] * side;
            if p <= 0 {
                continue;
            }
            let sq = &table[from as usize];
            if matches!(p, R | C) {
                for ray in &sq.rays {
                    let mut screen = false;
                    for &to in ray {
                        if cells[to as usize] == 0 {
                            if !screen && !captures_only && add(cells, from, to) {
                                return true;
                            }
                        } else if p == R || screen {
                            if add(cells, from, to) {
                                return true;
                            }
                            break;
                        } else {
                            screen = true;
                        }
                    }
                }
            } else {
                for &(to, block) in &sq.steps[(p * side + 7) as usize] {
                    if block.is_none_or(|i| cells[i as usize] == 0) && add(cells, from, to) {
                        return true;
                    }
                }
            }
        }
        false
    }
}
