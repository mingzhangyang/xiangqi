use crate::board::{Board, H, P};

// Reuse the retrograde solver's output. Record offsets at compile time
// so a probe never allocates or parses text. Each row has 90 × 2 entries.
const DATA: &[u8] = include_bytes!("../../../engine/endgame-data.ts");
static ROWS: [usize; 4 * 81] = {
    let mut rows = [0; 4 * 81];
    let mut n = 0;
    let mut i = 0;
    while i < DATA.len() {
        if DATA[i] == b'\'' {
            let start = i + 1;
            i = start;
            while DATA[i] != b'\'' {
                i += 1;
            }
            if i - start == 180 {
                rows[n] = start;
                n += 1;
            }
        }
        i += 1;
    }
    assert!(n == rows.len());
    rows
};

/// Exact side-to-move score before ply adjustment, or None for a position
/// outside the solved set (including illegal positions in the table).
pub fn probe(b: &Board) -> Option<i32> {
    if b.pieces > 3 {
        return None;
    }
    let mut red = usize::from(b.king(1)?);
    let mut black = usize::from(b.king(-1)?);
    if red / 9 < 7
        || black / 9 > 2
        || !(3..=5).contains(&(red % 9))
        || !(3..=5).contains(&(black % 9))
    {
        return None;
    }
    if b.pieces == 2 {
        return (red % 9 != black % 9).then_some(0);
    }
    let mut attacker = b.cells.iter().position(|p| (H..=P).contains(&p.abs()))?;
    let p = b.cells[attacker];
    if p < 0 {
        (red, black) = (89 - black, 89 - red);
        attacker = 89 - attacker;
    }
    let row = ((red / 9 - 7) * 3 + red % 9 - 3) * 9 + black / 9 * 3 + black % 9 - 3;
    let offset = ROWS[(p.abs() - H) as usize * 81 + row];
    let symbol = DATA[offset + 2 * attacker + usize::from(p.signum() != b.side)];
    let distance = match symbol {
        b'=' => return Some(0),
        b'A'..=b'Z' => symbol - b'A',
        b'a'..=b'z' => symbol - b'a' + 26,
        b'0'..=b'9' => symbol - b'0' + 52,
        _ => return None,
    };
    let score = 100_000 - i32::from(distance);
    Some(if distance % 2 == 1 { score } else { -score })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn generals_and_invalid_positions() {
        assert_eq!(probe(&Board::start()), None);
        let mut cells = [0; 90];
        cells[4] = -1;
        cells[84] = 1;
        assert_eq!(probe(&Board::new(cells, 1)), Some(0));
        cells[84] = 0;
        cells[85] = 1;
        assert_eq!(probe(&Board::new(cells, 1)), None);
    }
}
