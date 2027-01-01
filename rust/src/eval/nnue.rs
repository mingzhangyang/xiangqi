use crate::board::{Board, Move};

// Compile the canonical, minified training artifact once. Reject an incompatible
// schema, shape or quantization range at build time. No runtime model loader.
const DENSE: usize = 8;
const HIDDEN: usize = 16;
const FEATURES: usize = 700;
type Row = [i32; HIDDEN * 2];

const fn expect(json: &[u8], pos: &mut usize, token: &[u8]) {
    let mut i = 0;
    while i < token.len() {
        assert!(json[*pos] == token[i], "Unexpected NNUE format");
        *pos += 1;
        i += 1;
    }
}

const fn number(json: &[u8], pos: &mut usize, limit: i32) -> i32 {
    let negative = json[*pos] == b'-';
    if negative {
        *pos += 1;
    }
    assert!(json[*pos].is_ascii_digit());
    let mut n = 0;
    while json[*pos].is_ascii_digit() {
        n = n * 10 + (json[*pos] - b'0') as i32;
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
    weights: [[i32; HIDDEN]; DENSE],
    bias2: [i32; DENSE],
}

static MODEL: Model = parse(include_bytes!("../../../engine/phase8.json"), false);
static DEEP: Model = parse(include_bytes!("../../../engine/phase10.json"), true);

const fn parse(json: &[u8], deep: bool) -> Model {
    let mut m = Model {
        rows: [[0; HIDDEN * 2]; FEATURES + 1],
        bias: [0; HIDDEN * 2],
        output: [0; HIDDEN],
        weights: [[0; HIDDEN]; DENSE],
        bias2: [0; DENSE],
    };
    let mut pos = 0;
    if deep {
        expect(
            json,
            &mut pos,
            br#"{"schema":"yijing-nnue-v2","hidden":16,"dense":8,"input":["#,
        );
    } else {
        expect(
            json,
            &mut pos,
            br#"{"schema":"yijing-nnue-v1","hidden":16,"input":["#,
        );
    }
    let mut feature = 0;
    while feature < FEATURES {
        // Opposite color plane, mirrored rank, same folded file.
        let opposite =
            (feature + 350) % FEATURES / 50 * 50 + (9 - feature % 50 / 5) * 5 + feature % 5;
        let mut j = 0;
        while j < HIDDEN {
            if feature != 0 || j != 0 {
                expect(json, &mut pos, b",");
            }
            let w = number(json, &mut pos, 4096);
            m.rows[feature][j] = w;
            m.rows[opposite][j + HIDDEN] = w;
            j += 1;
        }
        feature += 1;
    }
    expect(json, &mut pos, br#"],"bias":["#);
    let mut i = 0;
    while i < HIDDEN {
        if i > 0 {
            expect(json, &mut pos, b",");
        }
        m.bias[i] = number(json, &mut pos, 4096);
        m.bias[i + HIDDEN] = m.bias[i];
        i += 1;
    }
    if deep {
        expect(json, &mut pos, br#"],"weights":["#);
        i = 0;
        while i < HIDDEN * DENSE {
            if i > 0 {
                expect(json, &mut pos, b",");
            }
            m.weights[i / HIDDEN][i % HIDDEN] = number(json, &mut pos, 4096);
            i += 1;
        }
        expect(json, &mut pos, br#"],"bias2":["#);
        i = 0;
        while i < DENSE {
            if i > 0 {
                expect(json, &mut pos, b",");
            }
            m.bias2[i] = number(json, &mut pos, 1048576);
            i += 1;
        }
    }
    expect(json, &mut pos, br#"],"output":["#);
    i = 0;
    let outputs = if deep { DENSE } else { HIDDEN };
    while i < outputs {
        if i > 0 {
            expect(json, &mut pos, b",");
        }
        m.output[i] = number(json, &mut pos, 8192);
        i += 1;
    }
    expect(json, &mut pos, b"]}");
    while pos < json.len() {
        assert!(json[pos].is_ascii_whitespace());
        pos += 1;
    }
    m
}

#[inline]
fn row(model: &Model, piece: i8, square: usize) -> &Row {
    if piece == 0 {
        return &model.rows[FEATURES];
    }
    let plane = if piece > 0 { piece - 1 } else { 6 - piece };
    let file = square % 9;
    &model.rows[plane as usize * 50 + square / 9 * 5 + file.min(8 - file)]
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
pub struct Accumulator {
    sums: Row,
    deep: bool,
}

impl Accumulator {
    pub fn new(b: &Board) -> Self {
        Self::from_board(b, false)
    }

    pub fn deep(b: &Board) -> Self {
        Self::from_board(b, true)
    }

    fn from_board(b: &Board, deep: bool) -> Self {
        let model = if deep { &DEEP } else { &MODEL };
        let mut sums = model.bias;
        for (i, &p) in b.cells.iter().enumerate() {
            if p == 0 {
                continue;
            }
            for (sum, w) in sums.iter_mut().zip(row(model, p, i)) {
                *sum += w;
            }
        }
        Self { sums, deep }
    }

    /// Call before applying the move to the board.
    pub fn child(&self, b: &Board, m: Move) -> Self {
        let (from, to) = (m.from as usize, m.to as usize);
        let p = b.cells[from];
        let model = if self.deep { &DEEP } else { &MODEL };
        Self {
            sums: update(
                &self.sums,
                row(model, p, from),
                row(model, p, to),
                row(model, b.cells[to], to),
            ),
            deep: self.deep,
        }
    }

    pub(super) fn red_score(&self) -> i32 {
        let sum = if self.deep {
            dense_dot(&self.sums)
        } else {
            dot(&self.sums)
        };
        // 256 × 16 quantization scale. Round ties away from zero.
        sum.signum() * ((sum.abs() + 2048) / 4096).min(96)
    }
}

// Both views share the same weights. Each dense sum is bounded by
// 2^20 + 16 * 4096 * 256, including the bias in scale 256^2.
fn dense_dot(row: &Row) -> i32 {
    let clipped = row.map(|n| n.clamp(0, 256));
    let activate = |n: i32| (n.clamp(0, 65536) + 128) >> 8;
    let mut sum = 0;
    for j in 0..DENSE {
        let mut red = DEEP.bias2[j];
        let mut black = red;
        for i in 0..HIDDEN {
            let w = DEEP.weights[j][i];
            red += w * clipped[i];
            black += w * clipped[i + HIDDEN];
        }
        sum += (activate(red) - activate(black)) * DEEP.output[j];
    }
    sum
}

#[cfg(any(test, not(target_arch = "x86_64"), feature = "scalar"))]
#[inline]
fn reference(row: &Row) -> i32 {
    (0..HIDDEN)
        .map(|i| {
            let activation = row[i].clamp(0, 256) - row[i + HIDDEN].clamp(0, 256);
            activation * MODEL.output[i]
        })
        .sum()
}

#[cfg(any(not(target_arch = "x86_64"), feature = "scalar"))]
use reference as dot;

// SSE2 is baseline on x86-64. Saturating narrowing before clipping is
// exact, since [0,256] lies inside i16. |weight| <= 8192 and 16 terms
// keep both the pairwise multiply-add and the final sum within i32.
#[cfg(all(target_arch = "x86_64", not(feature = "scalar")))]
#[inline]
fn dot(row: &Row) -> i32 {
    use std::arch::x86_64::*;
    // SAFETY: each load reads four consecutive i32 values. Each pack
    // reads eight, at offsets 0/8 in arrays of 16, or 0/8/16/24 in 32.
    unsafe {
        let pack = |p: *const i32| {
            _mm_packs_epi32(_mm_loadu_si128(p.cast()), _mm_loadu_si128(p.add(4).cast()))
        };
        let clip = |v| _mm_min_epi16(_mm_max_epi16(v, _mm_setzero_si128()), _mm_set1_epi16(256));
        let mut total = _mm_setzero_si128();
        for i in [0, 8] {
            let p = row.as_ptr().add(i);
            let diff = _mm_sub_epi16(clip(pack(p)), clip(pack(p.add(HIDDEN))));
            let weights = pack(MODEL.output.as_ptr().add(i));
            total = _mm_add_epi32(total, _mm_madd_epi16(diff, weights));
        }
        let mut lanes = [0i32; 4];
        _mm_storeu_si128(lanes.as_mut_ptr().cast(), total);
        lanes.iter().sum()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn vector_matches_reference_before_rounding() {
        for mut row in MODEL.rows {
            for i in 0..row.len() {
                row[i] = [i32::MIN, -1, 0, 255, 256, 257, 65536, i32::MAX][i % 8];
                assert_eq!(dot(&row), reference(&row));
            }
        }
    }
}

#[cfg(all(test, target_arch = "x86_64", not(feature = "scalar")))]
#[test]
#[ignore = "run with --release --ignored --nocapture on a quiet host"]
fn time_dot() {
    use std::{hint::black_box, time::Instant};
    const REPEATS: usize = 2048;
    fn measure(kernel: fn(&Row) -> i32) -> (u128, i64) {
        let start = Instant::now();
        let mut sum = 0_i64;
        for _ in 0..REPEATS {
            for row in &MODEL.rows {
                sum += black_box(kernel(black_box(row))) as i64;
            }
        }
        (start.elapsed().as_nanos(), sum)
    }
    let mut scalar = vec![];
    let mut sse2 = vec![];
    for n in 0..11 {
        let (a, b) = if n % 2 == 0 {
            (measure(reference), measure(dot))
        } else {
            let b = measure(dot);
            (measure(reference), b)
        };
        assert_eq!(a.1, b.1);
        if n > 0 {
            scalar.push(a.0);
            sse2.push(b.0);
        }
    }
    println!(
        "{{\"callsPerRound\":{},\"scalarNs\":{:?},\"sse2Ns\":{:?}}}",
        REPEATS * MODEL.rows.len(),
        scalar,
        sse2
    );
}
