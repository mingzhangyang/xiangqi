use crate::board::{Board, Move};

// Compile the canonical, minified training artifact once. Reject an incompatible
// schema, shape or quantization range at build time. No runtime model loader.
const JSON: &[u8] = include_bytes!("../../../engine/phase8.json");
const HIDDEN: usize = 16;
const FEATURES: usize = 700;
type Row = [i32; HIDDEN * 2];

const fn expect(pos: &mut usize, token: &[u8]) {
    let mut i = 0;
    while i < token.len() {
        assert!(JSON[*pos] == token[i], "Unexpected phase8.json format");
        *pos += 1;
        i += 1;
    }
}

const fn number(pos: &mut usize, limit: i32) -> i32 {
    let negative = JSON[*pos] == b'-';
    if negative {
        *pos += 1;
    }
    assert!(JSON[*pos].is_ascii_digit());
    let mut n = 0;
    while JSON[*pos].is_ascii_digit() {
        n = n * 10 + (JSON[*pos] - b'0') as i32;
        assert!(n <= limit);
        *pos += 1;
    }
    if negative {
        -n
    } else {
        n
    }
}

struct Model {
    // Pack both perspectives into one contiguous row per folded Red feature.
    // One extra all-zero row handles non-captures.
    rows: [Row; FEATURES + 1],
    bias: Row,
    output: [i32; HIDDEN],
}

static MODEL: Model = {
    let mut m = Model {
        rows: [[0; HIDDEN * 2]; FEATURES + 1],
        bias: [0; HIDDEN * 2],
        output: [0; HIDDEN],
    };
    let mut pos = 0;
    expect(
        &mut pos,
        br#"{"schema":"yijing-nnue-v1","hidden":16,"input":["#,
    );
    let mut feature = 0;
    while feature < FEATURES {
        // Opposite color plane, mirrored rank, same folded file.
        let opposite =
            (feature + 350) % FEATURES / 50 * 50 + (9 - feature % 50 / 5) * 5 + feature % 5;
        let mut j = 0;
        while j < HIDDEN {
            if feature != 0 || j != 0 {
                expect(&mut pos, b",");
            }
            let w = number(&mut pos, 4096);
            m.rows[feature][j] = w;
            m.rows[opposite][j + HIDDEN] = w;
            j += 1;
        }
        feature += 1;
    }
    expect(&mut pos, br#"],"bias":["#);
    let mut i = 0;
    while i < HIDDEN {
        if i > 0 {
            expect(&mut pos, b",");
        }
        m.bias[i] = number(&mut pos, 4096);
        m.bias[i + HIDDEN] = m.bias[i];
        i += 1;
    }
    expect(&mut pos, br#"],"output":["#);
    i = 0;
    while i < HIDDEN {
        if i > 0 {
            expect(&mut pos, b",");
        }
        m.output[i] = number(&mut pos, 8192);
        i += 1;
    }
    expect(&mut pos, b"]}");
    assert!(pos == JSON.len() || (pos + 1 == JSON.len() && JSON[pos] == b'\n'));
    m
};

#[inline]
fn row(piece: i8, square: usize) -> &'static Row {
    if piece == 0 {
        return &MODEL.rows[FEATURES];
    }
    let plane = if piece > 0 { piece - 1 } else { 6 - piece };
    let file = square % 9;
    &MODEL.rows[plane as usize * 50 + square / 9 * 5 + file.min(8 - file)]
}

#[inline]
fn update(prev: &Row, src: &Row, dst: &Row, victim: &Row) -> Row {
    let mut next = [0; HIDDEN * 2];
    for i in 0..next.len() {
        next[i] = prev[i] - src[i] + dst[i] - victim[i];
    }
    next
}

/// One immutable frame per ply. Siblings derive from the same parent, so
/// unmaking a move never requires reversing rounded or clipped activations.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Accumulator(Row);

impl Accumulator {
    pub fn new(b: &Board) -> Self {
        let mut sums = MODEL.bias;
        for (i, &p) in b.cells.iter().enumerate() {
            if p == 0 {
                continue;
            }
            for (sum, w) in sums.iter_mut().zip(row(p, i)) {
                *sum += w;
            }
        }
        Self(sums)
    }

    /// Call before applying the move to the board.
    pub fn child(&self, b: &Board, m: Move) -> Self {
        let (from, to) = (m.from as usize, m.to as usize);
        let p = b.cells[from];
        Self(update(
            &self.0,
            row(p, from),
            row(p, to),
            row(b.cells[to], to),
        ))
    }

    pub(super) fn red_score(&self) -> i32 {
        let mut sum = 0;
        for i in 0..HIDDEN {
            let activation = self.0[i].clamp(0, 256) - self.0[i + HIDDEN].clamp(0, 256);
            sum += activation * MODEL.output[i];
        }
        // 256 × 16 quantization scale. Round ties away from zero.
        sum.signum() * ((sum.abs() + 2048) / 4096).min(96)
    }
}
