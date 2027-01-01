//! Read the independent score oracle from tools/eval9.ts.
use std::io::{self, BufRead};
use yijing::{
    board::{Board, Move},
    eval::{evaluate, probe, Accumulator},
};

fn replay(tokens: &str) {
    let mut b = Board::start();
    let mut acc = Accumulator::new(&b);
    let mut deep = Accumulator::deep(&b);
    let mut stack = Vec::new();
    let mut tokens = tokens.split_whitespace();
    while let Some(code) = tokens.next() {
        let m = Move::parse(code).unwrap();
        let classic = tokens.next().unwrap().parse::<i32>().unwrap();
        let neural = tokens.next().unwrap().parse::<i32>().unwrap();
        let expected = tokens.next().unwrap().parse::<i32>().unwrap();
        let next = deep.child(&b, m);
        let child = acc.child(&b, m);
        let parent = b.clone();
        let undo = b.make(m);
        stack.push((parent, acc, deep, m, undo));
        deep = next;
        assert_eq!(deep, Accumulator::deep(&b));
        assert_eq!(evaluate(&b, Some(&deep)), expected, "deep {}", b.fen());
        acc = child;
        assert_eq!(acc, Accumulator::new(&b), "incremental {}", b.fen());
        assert_eq!(evaluate(&b, None), classic, "classic {}", b.fen());
        assert_eq!(evaluate(&b, Some(&acc)), neural, "neural {}", b.fen());
    }
    while let Some((parent, saved, saved_deep, m, undo)) = stack.pop() {
        b.unmake(m, undo);
        assert_eq!(b, parent);
        assert_eq!(Accumulator::deep(&b), saved_deep);
        assert_eq!(Accumulator::new(&b), saved);
    }
}

fn main() {
    for (count, line) in io::stdin().lock().lines().enumerate() {
        let line = line.unwrap();
        if let Some(n) = line.strip_prefix("done ") {
            let (n, summary) = n.split_once(' ').unwrap();
            assert_eq!(n.parse::<usize>().unwrap(), count);
            println!("{summary}");
            return;
        } else if let Some(tokens) = line.strip_prefix("game ") {
            replay(tokens);
        } else {
            let (fen, expected) = line.rsplit_once(' ').unwrap();
            let expected = if expected == "-" {
                None
            } else {
                Some(expected.parse::<i32>().unwrap())
            };
            assert_eq!(probe(&Board::from_fen(fen).unwrap()), expected, "{fen}");
        }
    }
    panic!("truncated input");
}
