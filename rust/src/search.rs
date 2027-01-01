//! Iterative deepening with private per-search state. Only the transposition
//! table and cancellation flag are shared. A timeout can unwind any ply,
//! since no early return publishes the private board or partial variation.
use crate::{
    board::{Board, Move, K, R},
    eval::{evaluate, probe, Accumulator},
    now_ms,
    table::{Bound, Entry, Table},
};
use std::sync::atomic::{AtomicBool, Ordering};

const MATE: i32 = 100_000;
const WIN: i32 = MATE - 500;
const INF: i32 = MATE + 1;
const MAX_DEPTH: u8 = 64;
const PLIES: usize = MAX_DEPTH as usize + 8;
const PRICE: [i32; 8] = [0, 10000, 115, 120, 310, 645, 330, 70];

#[derive(Clone, Debug)]
pub struct Limits {
    pub depth: u8,
    /// Zero means unlimited for both clocks and nodes.
    pub time_ms: u64,
    pub nodes: u64,
    pub nnue: bool,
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
            nnue: false,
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
    killers: Vec<Move>,
    priorities: Vec<i32>,
    exchanges: Vec<Vec<Move>>,
}

impl OrderingState {
    fn new() -> Self {
        Self {
            history: [vec![0; 8100], vec![0; 8100]],
            killers: vec![Move::default(); PLIES],
            priorities: vec![0; 8100],
            exchanges: vec![Vec::new(); 90],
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
            } else if m == self.killers[ply] {
                100_000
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
    salt: u64,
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
        reduce: bool,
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
        if reduce {
            let reduced = -self.negamax(
                b,
                acc,
                Node {
                    depth: child.depth - 1,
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
        let key = b.hash ^ self.salt;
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
        let quiet = depth <= 0 && !b.in_check(b.side);
        let loss = -MATE + ply as i32;
        if quiet || depth <= -4 {
            let v = evaluate(b, acc);
            if v >= beta || depth <= -4 {
                return Ok(if b.has_move() { v } else { loss });
            }
            alpha = alpha.max(v);
        }
        let selective = depth >= 3 && beta == alpha + 1 && beta.abs() < WIN && !b.in_check(b.side);
        if selective
            && allow_null
            && b.pieces >= 16
            && b.cells.contains(&(b.side * R))
            && evaluate(b, acc) >= beta + 70
        {
            if !b.has_move() {
                return Ok(loss);
            }
            b.null_move();
            let value = -self.negamax(
                b,
                acc,
                Node {
                    depth: depth - 3,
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
                || (len == 2 && b.in_check(b.side))
                || (exposed && len <= 12)
                || ((len <= 12 || exposed) && !list.iter().any(|m| m.from == king))
        };
        let mut best = list[0];
        self.path.push(b.hash);
        for i in 0..len {
            let m = self.moves[ply][i];
            let captured = b.cells[m.to as usize] != 0;
            let next = acc.map(|a| a.child(b, m));
            let u = b.make(m);
            let reduce = selective
                && i >= 4
                && !captured
                && m != self.order.killers[ply]
                && Some(m) != preferred
                && !b.in_check(b.side)
                && -evaluate(b, next.as_ref()) + 105 < alpha;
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
                self.child(b, next.as_ref(), Node { alpha, ..node }, i > 0, reduce)?
            };
            b.unmake(m, u);
            if v > alpha {
                alpha = v;
                best = m;
                self.variation(ply, m);
            }
            if v >= beta {
                if !captured && depth > 0 {
                    self.order.killers[ply] = m;
                    let score = &mut self.order.history[usize::from(b.side < 0)][index(m)];
                    *score = (*score + depth * depth).min(99_999);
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
                    let v = self.child(b, next.as_ref(), parent, i > 0, false)?;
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
        salt: if limits.nnue {
            0x79c7_ab89_0446_0021
        } else {
            0
        },
        draws: 0,
    };
    state.moves[0] = root;
    let solved = b.pieces <= 3 && probe(&b).is_some();
    let acc = limits.nnue.then(|| Accumulator::new(&b));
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
