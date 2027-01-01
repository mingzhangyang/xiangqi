use yijing::board::{Board, Move};

fn perft(b: &mut Board, depth: usize) -> usize {
    let mut moves = Vec::new();
    b.generate(&mut moves, false);
    if depth == 1 {
        return moves.len();
    }
    let mut count = 0;
    for m in moves {
        let u = b.make(m);
        count += perft(b, depth - 1);
        b.unmake(m, u);
    }
    count
}

#[test]
fn opening() {
    let mut b = Board::start();
    for (i, n) in [44, 1920, 79666, 3290240].into_iter().enumerate() {
        assert_eq!(perft(&mut b, i + 1), n);
        assert_eq!(b, Board::start());
    }
    b.null_move();
    assert_ne!(b.hash, Board::start().hash);
    assert_eq!(b, Board::new(b.cells, -1));
    b.null_move();
    assert_eq!(b, Board::start());
}

#[test]
fn formats() {
    let fen = "rheakaehr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RHEAKAEHR r - - 0 1";
    assert_eq!(Board::from_fen(fen).unwrap(), Board::start());
    assert_eq!(Move::parse("h2e2").unwrap(), Move { from: 70, to: 67 });
    for invalid in ["a0a0", "i9j9", "a1b", "e0e12", "B2c2", "-1a1"] {
        assert!(Move::parse(invalid).is_none());
    }
    for invalid in [
        "",
        "9/9/9/9/9/9/9/9/9/9 w",
        "4k4/9/9/9/9/9/9/9/9/4KK3 w",
        "4k4/9/9/9/9/9/9/9/9/4K4 x",
        "4k4/9/9/9/9/9/9/9/9/4K3 w",
        "4k4/9/9/9/9/9/9/9/9/9K w",
    ] {
        assert!(Board::from_fen(invalid).is_err());
    }
}

#[test]
fn exposed_generals_and_stalemate() {
    let mut b = Board::from_fen("4k4/9/9/9/4R4/9/9/9/9/4K4 w").unwrap();
    let mut list = vec![];
    b.generate(&mut list, false);
    assert!(!list.contains(&Move::parse("e5d5").unwrap()));
    let mut b = Board::from_fen("3k5/9/9/9/4r4/9/9/3r5/5p3/4K4 w").unwrap();
    assert!(b.in_check(1));
    assert!(!b.has_move());
    let mut b = Board::from_fen("3k5/9/9/9/9/9/9/9/3r1r3/4K4 w").unwrap();
    assert!(!b.in_check(1));
    assert!(!b.has_move());
}

#[test]
#[ignore = "requires Node.js 24 and phase7-games.json"]
fn typescript_oracle() {
    let output = std::process::Command::new("node")
        .arg("../tools/board9.ts")
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let mut b = Board::start();
    let mut legal = vec![];
    let mut captures = vec![];
    let mut sources = vec![];
    let mut undo = vec![];
    let (mut games, mut plies, mut taken) = (0, 0, 0);
    for row in std::str::from_utf8(&output.stdout).unwrap().lines() {
        let [fen, check, expected, token]: [&str; 4] =
            row.split('\t').collect::<Vec<_>>().try_into().unwrap();
        assert_eq!(b.fen(), fen);
        assert_eq!(b, Board::from_fen(fen).unwrap());
        assert_eq!(b.in_check(b.side), check == "1");
        let before = b.clone();
        b.generate(&mut legal, false);
        assert_eq!(b.has_move(), !legal.is_empty());
        assert_eq!(
            legal
                .iter()
                .map(ToString::to_string)
                .collect::<Vec<_>>()
                .join(" "),
            expected,
            "{fen}"
        );
        b.generate(&mut captures, true);
        assert!(captures
            .iter()
            .eq(legal.iter().filter(|m| b.cells[m.to as usize] != 0)));
        for to in 0..90 {
            if b.cells[to as usize] * b.side >= 0 {
                continue;
            }
            b.capture_sources(to, &mut sources);
            sources.retain(|&m| {
                let u = b.make(m);
                let ok = !b.in_check(-b.side);
                b.unmake(m, u);
                ok
            });
            sources.sort_by_key(|m| m.from);
            assert!(sources.iter().eq(captures.iter().filter(|m| m.to == to)));
        }
        assert_eq!(b, before);
        if token == "-" {
            while let Some((m, u, prev)) = undo.pop() {
                b.unmake(m, u);
                assert_eq!(b, prev);
            }
            assert_eq!(b, Board::start());
            games += 1;
        } else {
            let m = Move::parse(token).unwrap();
            assert!(legal.contains(&m));
            let u = b.make(m);
            if u.captured != 0 {
                taken += 1;
            }
            undo.push((m, u, before));
            plies += 1;
        }
    }
    assert_eq!((games, plies, taken), (96, 12337, 1903));
}
