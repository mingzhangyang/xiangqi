//! Iterative deepening with private per-search state. Only the transposition
//! table and cancellation flag are shared. A timeout can unwind any ply,
//! since no early return publishes the private board or partial variation.
use crate::{
    board::{Board, Move, K, R},
    eval::{classical, evaluate, probe, Accumulator},
    now_ms,
    table::{Bound, Entry, Table},
};
use std::sync::atomic::{AtomicBool, Ordering};

const MATE: i32 = 100_000;
const WIN: i32 = MATE - 500;
const INF: i32 = MATE + 1;
const MAX_DEPTH: u8 = 64;
const Q_DEPTH: i32 = 8;
// Allow one defensive extension, the quiescence tail and a child PV slot.
const PLIES: usize = MAX_DEPTH as usize + Q_DEPTH as usize + 3;
const PRICE: [i32; 8] = [0, 10000, 115, 120, 310, 645, 330, 70];

/// Both learned residuals were trained against the legacy evaluator.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub enum Eval {
    #[default]
    Classic,
    Nnue,
    Deep,
    Legacy,
}

impl Eval {
    pub fn from_code(code: u32) -> Option<Self> {
        match code {
            0 => Some(Self::Classic),
            1 => Some(Self::Nnue),
            2 => Some(Self::Deep),
            3 => Some(Self::Legacy),
            _ => None,
        }
    }

    fn score(self, b: &Board, acc: Option<&Accumulator>) -> i32 {
        if self == Self::Classic {
            classical(b)
        } else {
            evaluate(b, acc)
        }
    }

    fn salt(self) -> u64 {
        match self {
            Self::Classic => 0,
            Self::Nnue => 0x79c7_ab89_0446_0021,
            Self::Deep => 0x4f02_91ac_a3da_7ef5,
            Self::Legacy => 0xf959_12b1_7499_a86b,
        }
    }
}

#[derive(Clone, Debug)]
pub struct Limits {
    pub depth: u8,
    /// Zero means unlimited for both clocks and nodes.
    pub time_ms: u64,
    pub nodes: u64,
    pub eval: Eval,
    /// Position hashes (including turn) before the root, oldest first.
    pub previous: Vec<u64>,
    /// Zero is the main search. Helpers vary root ordering.
    pub worker: usize,
    /// UCCI banmoves or the complement of UCI searchmoves. Root only.
    pub excluded: Vec<Move>,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            depth: 4,
            time_ms: 0,
            nodes: 0,
            eval: Eval::default(),
            previous: Vec::new(),
            worker: 0,
            excluded: Vec::new(),
        }
    }
}

#[derive(Clone, Debug, Default)]
pub struct Report {
    pub best: Option<Move>,
    pub score: i32,
    pub depth: u8,
    pub nodes: u64,
    pub pv: Vec<Move>,
}

struct Budget<'a> {
    stop: &'a AtomicBool,
    deadline: f64,
    max: u64,
    nodes: u64,
    poll: u64,
}

#[derive(Debug)]
struct Interrupted;
type SearchResult<T> = Result<T, Interrupted>;

impl Budget<'_> {
    fn visit(&mut self) -> SearchResult<()> {
        if self.nodes >= self.max || self.stop.load(Ordering::Relaxed) {
            return Err(Interrupted);
        }
        if self.nodes >= self.poll {
            let left = self.deadline - now_ms();
            if left <= 0. {
                return Err(Interrupted);
            }
            self.poll = self.nodes
                + if left < 0.5 {
                    1
                } else if left < 3. {
                    16
                } else {
                    128
                };
        }
        self.nodes += 1;
        Ok(())
    }
}

fn index(m: Move) -> usize {
    m.from as usize * 90 + m.to as usize
}
fn price(p: i8) -> i32 {
    PRICE[p.unsigned_abs() as usize]
}

/// Optional recaptures on one square. Recompute screens, horse legs and pins
/// after each exchange. The floor suffices for a sign-only SEE cutoff.
fn gain(b: &mut Board, to: u8, beta: i32, scratch: &mut [Vec<Move>]) -> i32 {
    let victim = b.cells[to as usize];
    if victim.abs() == K {
        return 0;
    }
    let value = price(victim);
    let (list, next) = scratch.split_first_mut().unwrap();
    b.capture_sources(to, list);
    let mut best = 0;
    for &m in list.iter() {
        let u = b.make(m);
        if !b.in_check(-b.side) {
            let floor = value - price(b.cells[to as usize]);
            best = best.max(if floor >= beta {
                floor
            } else {
                value - gain(b, to, value - best, next)
            });
        }
        b.unmake(m, u);
        if best >= beta || best == value {
            break;
        }
    }
    best
}

#[derive(Default)]
struct OrderingState {
    history: [Vec<i32>; 2],
    killers: Vec<[Move; 2]>,
    priorities: Vec<i32>,
    exchanges: Vec<Vec<Move>>,
}

impl OrderingState {
    fn new() -> Self {
        Self {
            history: [vec![0; 8100], vec![0; 8100]],
            killers: vec![[Move::default(); 2]; PLIES],
            priorities: vec![0; 8100],
            exchanges: vec![Vec::new(); 90],
        }
    }

    // Keep history bounded and let recent results displace early cutoffs.
    // Penalize the quiet moves tried before this refutation too.
    fn cutoff(&mut self, b: &Board, ply: usize, depth: i32, m: Move, prior: &[Move]) {
        let killers = &mut self.killers[ply];
        if killers[0] != m {
            *killers = [m, killers[0]];
        }
        let scores = &mut self.history[usize::from(b.side < 0)];
        let bonus = (depth * depth * 32).min(2048);
        let mut update = |mv, delta: i32| {
            let h = &mut scores[index(mv)];
            *h += delta - *h * delta.abs() / 8192;
        };
        update(m, bonus);
        for &mv in prior {
            if b.cells[mv.to as usize] == 0 {
                update(mv, -bonus / 2);
            }
        }
    }

    fn order(
        &mut self,
        b: &mut Board,
        list: &mut [Move],
        ply: usize,
        preferred: Option<Move>,
        captures_only: bool,
    ) {
        if list.len() < 2 {
            return;
        }
        let scores = &self.history[usize::from(b.side < 0)];
        for &m in list.iter() {
            let target = b.cells[m.to as usize];
            self.priorities[index(m)] = if Some(m) == preferred {
                1_000_000
            } else if target != 0 {
                let victim = price(target);
                let attacker = price(b.cells[m.from as usize]);
                let mut p = 200_000 + victim * 20 - attacker;
                if !captures_only && victim < attacker {
                    let u = b.make(m);
                    if gain(b, m.to, victim + 1, &mut self.exchanges) > victim {
                        p -= 300_000;
                    }
                    b.unmake(m, u);
                }
                p
            } else if m == self.killers[ply][0] {
                100_000
            } else if m == self.killers[ply][1] {
                90_000
            } else {
                scores[index(m)]
            };
        }
        // Stable ties preserve generator order, including during root retries.
        for i in 1..list.len() {
            let m = list[i];
            let score = self.priorities[index(m)];
            let mut j = i;
            while j > 0 && self.priorities[index(list[j - 1])] < score {
                list[j] = list[j - 1];
                j -= 1;
            }
            list[j] = m;
        }
    }
}

fn prefer(list: &mut [Move], m: Option<Move>) {
    if let Some(i) = list.iter().position(|&q| Some(q) == m) {
        list.swap(0, i);
    }
}

#[derive(Default)]
struct Guard {
    threat: Option<Move>,
    finish: Option<Move>,
    proofs: Vec<(Move, i32)>,
}

fn third_occurrence(path: &[u64], hash: u64) -> bool {
    path.contains(&hash) && path.iter().filter(|&&h| h == hash).nth(1).is_some()
}

impl Guard {
    // Exhaustive short-mate proof includes quiet threats and stalemate.
    // It consumes the same budget as the preceding iteration.
    fn loss(
        &mut self,
        root: &Board,
        candidate: Move,
        path: &[u64],
        budget: &mut Budget,
    ) -> SearchResult<i32> {
        budget.visit()?;
        let mut b = root.clone();
        b.make(candidate);
        // Positions in a legal three-ply sequence are all distinct.
        // Only the earlier history can make one the third occurrence.
        if third_occurrence(path, b.hash) {
            return Ok(0);
        }
        let (mut attacks, mut defenses, mut replies) = (Vec::new(), Vec::new(), Vec::new());
        b.generate(&mut attacks, false);
        prefer(&mut attacks, self.threat);
        let mut forced = false;
        for attack in attacks {
            budget.visit()?;
            let a = b.make(attack);
            if third_occurrence(path, b.hash) {
                b.unmake(attack, a);
                continue;
            }
            if forced {
                if !b.has_move() {
                    return Ok(2);
                }
            } else {
                b.generate(&mut defenses, false);
                if defenses.is_empty() {
                    return Ok(2);
                }
                forced = true;
                for &defense in &defenses {
                    budget.visit()?;
                    let d = b.make(defense);
                    if third_occurrence(path, b.hash) {
                        b.unmake(defense, d);
                        forced = false;
                        break;
                    }
                    b.generate(&mut replies, false);
                    prefer(&mut replies, self.finish);
                    let mut terminal = false;
                    for &reply in &replies {
                        budget.visit()?;
                        let u = b.make(reply);
                        terminal = !b.has_move();
                        b.unmake(reply, u);
                        if terminal {
                            self.finish = Some(reply);
                            break;
                        }
                    }
                    b.unmake(defense, d);
                    if !terminal {
                        forced = false;
                        break;
                    }
                }
                if forced {
                    self.threat = Some(attack);
                }
            }
            b.unmake(attack, a);
        }
        Ok(if forced { 4 } else { 0 })
    }
}

struct Search<'a> {
    budget: Budget<'a>,
    table: &'a Table,
    order: OrderingState,
    moves: Vec<Vec<Move>>,
    pv: Vec<Vec<Move>>,
    path: Vec<u64>,
    guard: Guard,
    eval: Eval,
    draws: u64,
}

fn distance(score: i32, ply: usize) -> i32 {
    if score.abs() >= WIN {
        score.signum() * ply as i32
    } else {
        0
    }
}

#[derive(Clone, Copy)]
struct Node {
    ply: usize,
    depth: i32,
    alpha: i32,
    beta: i32,
    extended: bool,
    allow_null: bool,
    synthetic: bool,
}

impl Search<'_> {
    fn variation(&mut self, ply: usize, m: Move) {
        let (here, children) = self.pv.split_at_mut(ply + 1);
        here[ply].clear();
        here[ply].push(m);
        here[ply].extend_from_slice(&children[0]);
    }

    // The move is on the board. Windows and depth still refer to its parent.
    fn child(
        &mut self,
        b: &mut Board,
        acc: Option<&Accumulator>,
        parent: Node,
        later: bool,
        reduction: i32,
    ) -> SearchResult<i32> {
        let child = Node {
            ply: parent.ply + 1,
            depth: parent.depth - 1,
            alpha: -parent.beta,
            beta: -parent.alpha,
            extended: false,
            allow_null: true,
            synthetic: parent.synthetic,
        };
        let scout = Node {
            alpha: child.beta - 1,
            ..child
        };
        if reduction > 0 {
            let reduced = -self.negamax(
                b,
                acc,
                Node {
                    depth: child.depth - reduction,
                    ..scout
                },
            )?;
            if reduced <= parent.alpha {
                return Ok(reduced);
            }
        }
        if later && parent.depth > 1 && parent.beta > parent.alpha + 1 {
            let v = -self.negamax(b, acc, scout)?;
            if v <= parent.alpha || v >= parent.beta {
                return Ok(v);
            }
        }
        Ok(-self.negamax(b, acc, child)?)
    }

    fn negamax(
        &mut self,
        b: &mut Board,
        acc: Option<&Accumulator>,
        node: Node,
    ) -> SearchResult<i32> {
        self.budget.visit()?;
        let Node {
            ply,
            depth,
            mut alpha,
            beta,
            extended,
            allow_null,
            synthetic,
        } = node;
        self.pv[ply].clear();
        let draws = self.draws;
        if !synthetic && third_occurrence(&self.path, b.hash) {
            self.draws += 1;
            return Ok(0);
        }
        if b.pieces <= 3 {
            if let Some(v) = probe(b) {
                return Ok(v - distance(v, ply));
            }
        }
        let cacheable = depth > 0 && !extended && !synthetic;
        let key = b.hash ^ self.eval.salt();
        let mut preferred = None;
        if cacheable {
            if let Some(e) = self.table.probe(key) {
                preferred = Some(e.best);
                if i32::from(e.depth) >= depth {
                    let v = e.score - distance(e.score, ply);
                    if match e.bound {
                        Bound::Exact => true,
                        Bound::Lower => v >= beta,
                        Bound::Upper => v <= alpha,
                    } {
                        self.pv[ply].push(e.best);
                        return Ok(v);
                    }
                }
            }
        }
        let in_check = b.in_check(b.side);
        let quiet = depth <= 0 && !in_check;
        let loss = -MATE + ply as i32;
        if quiet || depth <= -Q_DEPTH {
            let v = self.eval.score(b, acc);
            if v >= beta || depth <= -Q_DEPTH {
                return Ok(if b.has_move() { v } else { loss });
            }
            alpha = alpha.max(v);
        }
        let scout = beta == alpha + 1 && beta.abs() < WIN;
        let selective = depth > 0 && !in_check && !extended && b.pieces >= 8;
        if scout
            && selective
            && depth >= 3
            && allow_null
            && b.pieces >= 12
            && b.cells.contains(&(b.side * R))
            && self.eval.score(b, acc) >= beta
        {
            if !b.has_move() {
                return Ok(loss);
            }
            b.null_move();
            let value = -self.negamax(
                b,
                acc,
                Node {
                    depth: depth - 3 - depth / 5,
                    ply: ply + 1,
                    alpha: -beta,
                    beta: 1 - beta,
                    allow_null: false,
                    extended: false,
                    synthetic: true,
                },
            )?;
            b.null_move();
            if value >= beta {
                return Ok(beta);
            }
        }

        let list = &mut self.moves[ply];
        b.generate(list, quiet);
        if list.is_empty() {
            return Ok(if quiet && b.has_move() { alpha } else { loss });
        }
        self.order.order(b, list, ply, preferred, quiet);
        let len = list.len();
        let extend = depth == 1 && !extended && {
            let king = b.king(b.side).unwrap_or(90);
            let exposed = if b.side > 0 { king < 81 } else { king >= 9 };
            len == 1
                || (len == 2 && in_check)
                || (exposed && len <= 12)
                || ((len <= 12 || exposed) && !list.iter().any(|m| m.from == king))
        };
        let mut best = list[0];
        self.path.push(b.hash);
        for i in 0..len {
            let m = self.moves[ply][i];
            let target = b.cells[m.to as usize];
            let captured = target != 0;
            let next = acc.map(|a| a.child(b, m));
            let u = b.make(m);
            // Avoid losing exchanges in quiescence, but always search
            // checks, evasions, stalemate and transitions to the tablebase.
            if quiet
                && b.pieces > 3
                && price(target) < price(b.cells[m.to as usize])
                && !b.in_check(b.side)
                && gain(b, m.to, price(target) + 1, &mut self.order.exchanges) > price(target)
                && b.has_move()
            {
                b.unmake(m, u);
                continue;
            }
            let mut reduction = 0;
            if selective
                && !extend
                && !captured
                && i >= 4
                && alpha.abs() < WIN
                && Some(m) != preferred
                && !self.order.killers[ply].contains(&m)
                && !b.in_check(b.side)
            {
                let history = self.order.history[usize::from(b.side > 0)][index(m)];
                // Scout only: drop late, unpromising quiets near the horizon.
                if scout
                    && depth <= 2
                    && i >= 4 + 4 * depth as usize * depth as usize
                    && history <= 0
                    && b.has_move()
                // Quiet stalemate wins in Xiangqi.
                {
                    b.unmake(m, u);
                    continue;
                }
                // A reduced search that raises alpha must still pass a
                // full-depth search before it can alter the principal line.
                if depth >= 3 && history < 1536 {
                    reduction = 1
                        + i32::from(scout && depth >= 4 && i >= 10)
                        + i32::from(scout && depth >= 6 && i >= 20);
                }
            }
            let v = if extend {
                -self.negamax(
                    b,
                    next.as_ref(),
                    Node {
                        depth: 1,
                        ply: ply + 1,
                        alpha: -beta,
                        beta: -alpha,
                        allow_null: false,
                        extended: true,
                        synthetic,
                    },
                )?
            } else {
                self.child(b, next.as_ref(), Node { alpha, ..node }, i > 0, reduction)?
            };
            b.unmake(m, u);
            if v > alpha {
                alpha = v;
                best = m;
                self.variation(ply, m);
            }
            if v >= beta {
                if !captured && depth > 0 {
                    self.order.cutoff(b, ply, depth, m, &self.moves[ply][..i]);
                }
                break;
            }
        }
        self.path.pop();
        // A repetition is a property of the path. Its value and the bounds
        // it influenced must not be published as position-only TT entries.
        if cacheable && self.draws == draws {
            self.table.store(
                key,
                Entry {
                    best,
                    depth: depth as u8,
                    score: alpha + distance(alpha, ply),
                    bound: if alpha >= beta {
                        Bound::Lower
                    } else if alpha <= node.alpha {
                        Bound::Upper
                    } else {
                        Bound::Exact
                    },
                },
            );
        }
        Ok(alpha)
    }

    fn iteration(
        &mut self,
        b: &mut Board,
        acc: Option<&Accumulator>,
        depth: u8,
        preferred: Move,
        solved: bool,
    ) -> SearchResult<(Move, i32)> {
        loop {
            self.order
                .order(b, &mut self.moves[0], 0, Some(preferred), false);
            let mut best = preferred;
            let mut score = -INF;
            for i in 0..self.moves[0].len() {
                let m = self.moves[0][i];
                let proof = self
                    .guard
                    .proofs
                    .iter()
                    .find(|&&(p, _)| p == m)
                    .map(|&(_, loss)| loss);
                let v = if let Some(loss @ 1..) = proof {
                    self.pv[1].clear();
                    -MATE + loss
                } else {
                    let next = acc.map(|a| a.child(b, m));
                    let u = b.make(m);
                    let bias = if !solved
                        && self.path.iter().filter(|&&k| k == b.hash).take(2).count() == 1
                    {
                        85
                    } else {
                        0
                    };
                    let parent = Node {
                        depth: i32::from(depth),
                        alpha: score,
                        beta: INF,
                        ply: 0,
                        extended: false,
                        allow_null: false,
                        synthetic: false,
                    };
                    let v = self.child(b, next.as_ref(), parent, i > 0, 0)?;
                    b.unmake(m, u);
                    if v.abs() >= WIN {
                        v
                    } else {
                        v - bias
                    }
                };
                if v > score {
                    score = v;
                    best = m;
                    self.variation(0, m);
                }
            }
            if !(2..=3).contains(&depth)
                || self.moves[0].len() < 2
                || score.abs() >= WIN
                || self.guard.proofs.iter().any(|&(p, _)| p == best)
            {
                return Ok((best, score));
            }
            let loss = self.guard.loss(b, best, &self.path, &mut self.budget)?;
            self.guard.proofs.push((best, loss));
            if loss == 0 {
                return Ok((best, score));
            }
            // A proof can invalidate the prior alpha. Retry the whole layer.
        }
    }
}

pub fn search(board: &Board, limits: &Limits, tt: &Table, stop: &AtomicBool) -> Report {
    let timed = limits.time_ms > 0;
    let deadline = if timed {
        now_ms() + limits.time_ms as f64
    } else {
        f64::INFINITY
    };
    let mut b = board.clone();
    let mut root = Vec::new();
    b.generate(&mut root, false);
    root.retain(|m| !limits.excluded.contains(m));
    let Some(&fallback) = root.first() else {
        return Report {
            score: -MATE,
            ..Report::default()
        };
    };
    let offset = limits.worker % root.len();
    root.rotate_left(offset);
    let mut report = Report {
        best: Some(fallback),
        pv: vec![fallback],
        ..Report::default()
    };
    let mut best = root[0];
    let mut path = limits.previous.clone();
    path.push(b.hash);
    let mut state = Search {
        table: tt,
        path,
        budget: Budget {
            stop,
            deadline,
            nodes: 0,
            max: if limits.nodes > 0 {
                limits.nodes
            } else {
                u64::MAX
            },
            poll: if timed { 0 } else { u64::MAX },
        },
        guard: Guard::default(),
        order: OrderingState::new(),
        moves: vec![Vec::new(); PLIES],
        pv: vec![Vec::new(); PLIES],
        eval: limits.eval,
        draws: 0,
    };
    state.moves[0] = root;
    let solved = b.pieces <= 3 && probe(&b).is_some();
    let acc = match limits.eval {
        Eval::Nnue => Some(Accumulator::new(&b)),
        Eval::Deep => Some(Accumulator::deep(&b)),
        _ => None,
    };
    for depth in 1..=limits.depth.clamp(1, MAX_DEPTH) {
        let start = if timed { now_ms() } else { 0. };
        let Ok((candidate, score)) = state.iteration(&mut b, acc.as_ref(), depth, best, solved)
        else {
            break;
        };
        let stable = best == candidate;
        best = candidate;
        report.best = Some(best);
        report.pv.clone_from(&state.pv[0]);
        report.depth = depth;
        report.score = score;
        if solved || score >= WIN {
            break;
        }
        if timed && stable && depth >= 3 {
            let now = now_ms();
            if deadline - now < (now - start) * 0.5 {
                break;
            }
        }
    }
    report.nodes = state.budget.nodes;
    report
}

#[cfg(test)]
mod pruning_tests {
    use super::*;

    // Enter a specific window directly. The root always has a full window and
    // the short-mate guard could otherwise hide a missed win inside a scout.
    fn probe_node(fen: &str, depth: i32, alpha: i32, beta: i32) -> (i32, Vec<Move>, u64) {
        let mut b = Board::from_fen(fen).unwrap();
        let original = b.clone();
        let mut s = Search {
            budget: Budget {
                stop: &AtomicBool::new(false),
                deadline: f64::INFINITY,
                nodes: 0,
                max: 100_000,
                poll: u64::MAX,
            },
            table: &Table::new(0),
            order: OrderingState::new(),
            moves: vec![Vec::new(); PLIES],
            pv: vec![Vec::new(); PLIES],
            path: Vec::new(),
            guard: Guard::default(),
            eval: Eval::Classic,
            draws: 0,
        };
        let node = Node {
            ply: 0,
            depth,
            alpha,
            beta,
            extended: false,
            allow_null: true,
            synthetic: false,
        };
        let v = s.negamax(&mut b, None, node).unwrap();
        assert_eq!(b, original);
        assert!(s.path.is_empty());
        (v, s.pv.remove(0), s.budget.nodes)
    }

    #[test]
    fn scout_does_not_discard_a_late_stalemate() {
        // i3f3 covers the last escape. It is the 25th quiet move and
        // gives no check, so a move-count cutoff must preserve it.
        let fen = "4k4/C8/4P4/8P/9/9/8R/9/9/2BK1AB2 w";
        let (value, pv, _) = probe_node(fen, 1, 5000, 5001);
        assert_eq!(value, MATE - 1);
        assert_eq!(pv, [Move::parse("i3f3").unwrap()]);
    }

    #[test]
    fn quiescence_skips_a_losing_exchange_unless_it_checks() {
        // Only available capture is a3a8, trading a rook for a pawn.
        let quiet = "r4k3/p8/9/9/9/9/R8/9/9/3K5 w";
        let (value, _, nodes) = probe_node(quiet, 0, -INF, INF);
        assert_eq!(value, classical(&Board::from_fen(quiet).unwrap()));
        assert_eq!(nodes, 1);
        let checking = "r8/p3k4/9/9/9/9/R8/9/9/3K5 w";
        let (_, _, nodes) = probe_node(checking, 0, -INF, INF);
        assert!(nodes > 1);
    }

    #[test]
    fn history_penalizes_quiets_only_and_keeps_two_distinct_killers() {
        let b = Board::start();
        let mut order = OrderingState::new();
        let first = Move::parse("b0c2").unwrap();
        let second = Move::parse("h0g2").unwrap();
        let capture = Move::parse("b2b9").unwrap();
        order.cutoff(&b, 1, 4, first, &[]);
        for _ in 0..128 {
            order.cutoff(&b, 1, 64, second, &[first, capture]);
        }
        assert_eq!(order.killers[1], [second, first]);
        assert!((-8192..0).contains(&order.history[0][index(first)]));
        assert!((1..=8192).contains(&order.history[0][index(second)]));
        assert_eq!(order.history[0][index(capture)], 0);
        assert_eq!(order.history[1][index(second)], 0);
    }
}
