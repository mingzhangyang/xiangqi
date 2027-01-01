//! UCI and UCCI share ICCS coordinates (a0..i9). Only the input thread
//! changes the game state. Workers own snapshots and share the hash table.
use std::{
    io::{self, BufRead, Write},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    thread::{self, JoinHandle},
    time::Instant,
};
use yijing::{
    board::{Board, Move},
    search::{Eval, Limits},
    smp::parallel,
    table::Table,
};

struct Position {
    board: Board,
    previous: Vec<u64>,
    banned: Vec<Move>,
}

fn position(args: &[&str]) -> Result<Position, String> {
    let split = args
        .iter()
        .position(|&s| s == "moves")
        .unwrap_or(args.len());
    let mut board = match &args[..split] {
        ["startpos"] => Board::start(),
        ["fen", fen @ ..] => Board::from_fen(&fen.join(" "))?,
        _ => return Err("expected startpos or fen".into()),
    };
    let mut previous = Vec::new();
    let mut legal = Vec::new();
    for &token in args.iter().skip(split + 1) {
        board.generate(&mut legal, false);
        let m = Move::parse(token)
            .filter(|m| legal.contains(m))
            .ok_or_else(|| format!("illegal move {token}"))?;
        if board.cells[m.to as usize] != 0 {
            previous.clear();
        } else {
            previous.push(board.hash);
        }
        board.make(m);
    }
    Ok(Position {
        board,
        previous,
        banned: Vec::new(),
    })
}

struct Config {
    ucci: bool,
    millis: bool,
    eval: Eval,
    threads: usize,
    hash: usize,
    table: Arc<Table>,
}

impl Config {
    fn reset(&mut self) {
        self.table = Arc::new(Table::new(self.hash));
    }
    fn identify(&self) {
        println!("id name Yijing 1.0\nid author Yijing");
        if self.ucci {
            println!("option usemillisec type check default false\noption newgame type button");
            println!("option hashsize type spin default 16 min 1 max 512\noption threads type spin default 1 min 1 max 32\noption eval type combo default classic var classic var nnue var deep var legacy\nucciok");
        } else {
            println!("option name Hash type spin default 16 min 1 max 512\noption name Threads type spin default 1 min 1 max 32\noption name Eval type combo default classic var classic var nnue var deep var legacy\noption name Clear Hash type button\nuciok");
        }
    }
    fn option(&mut self, args: &[&str]) {
        let args = args.strip_prefix(&["name"]).unwrap_or(args);
        let Some(name) = args.first() else { return };
        let val = args.last().unwrap();
        let on = matches!(*val, "true" | "1" | "on");
        match name.to_ascii_lowercase().as_str() {
            "hash" | "hashsize" => {
                if let Ok(n) = val.parse::<usize>() {
                    self.hash = n.clamp(1, 512);
                    self.reset();
                }
            }
            "threads" => {
                if let Ok(n) = val.parse::<usize>() {
                    self.threads = n.clamp(1, 32);
                }
            }
            "usemillisec" => self.millis = on,
            // Accept the 0.9 switch from existing clients.
            "nnue" => self.eval = if on { Eval::Nnue } else { Eval::Classic },
            "eval" => match val.to_ascii_lowercase().as_str() {
                "classic" => self.eval = Eval::Classic,
                "legacy" => self.eval = Eval::Legacy,
                "nnue" => self.eval = Eval::Nnue,
                "deep" => self.eval = Eval::Deep,
                _ => println!("info string unsupported Eval {val}"),
            },
            "newgame" | "clear" => self.reset(),
            _ => println!("info string unsupported option {name}"),
        }
    }
    fn limits(&self, args: &[&str], pos: &Position) -> Limits {
        let get = |name: &str| {
            args.windows(2)
                .find(|w| w[0] == name)
                .and_then(|w| w[1].parse::<u64>().ok())
        };
        let red = pos.board.side == 1;
        let unit = if self.ucci && !self.millis { 1000 } else { 1 };
        let clock = get(if red { "wtime" } else { "btime" }).or_else(|| get("time"));
        let inc = get(if red { "winc" } else { "binc" })
            .or_else(|| get("increment"))
            .unwrap_or(0);
        let moves = get("movestogo").unwrap_or(30).max(1);
        let time_ms = if args.contains(&"infinite") {
            0
        } else if let Some(t) = get("movetime") {
            t.max(1)
        } else if let Some(t) = clock {
            let left = t.saturating_mul(unit);
            (left / moves)
                .saturating_add(inc.saturating_mul(unit) / 2)
                .min(left.saturating_sub(20))
                .max(1)
        } else {
            0
        };
        let depth = get("depth")
            .unwrap_or(if args.is_empty() { 5 } else { 64 })
            .clamp(1, 64) as u8;
        let mut excluded = pos.banned.clone();
        if let Some(index) = args.iter().position(|&s| s == "searchmoves") {
            let allowed: Vec<_> = args[index + 1..]
                .iter()
                .map_while(|s| Move::parse(s))
                .collect();
            let mut legal = Vec::new();
            pos.board.clone().generate(&mut legal, false);
            excluded.extend(legal.into_iter().filter(|m| !allowed.contains(m)));
        }
        Limits {
            excluded,
            depth,
            time_ms,
            nodes: get("nodes").map_or(0, |n| n.max(1)),
            eval: self.eval,
            previous: pos.previous.clone(),
            worker: 0,
        }
    }
}

struct Job {
    stop: Arc<AtomicBool>,
    thread: JoinHandle<()>,
}
fn finish(job: &mut Option<Job>, cancel: bool) {
    if let Some(job) = job.take() {
        if cancel {
            job.stop.store(true, Ordering::Relaxed);
            job.thread.thread().unpark();
        }
        job.thread.join().expect("search failed");
    }
}

fn start(pos: &Position, cfg: &Config, args: &[&str]) -> Job {
    let limits = cfg.limits(args, pos);
    let board = pos.board.clone();
    let table = cfg.table.clone();
    let threads = cfg.threads;
    let ucci = cfg.ucci;
    let stop = Arc::new(AtomicBool::new(false));
    let signal = stop.clone();
    let infinite = args.contains(&"infinite");
    let thread = thread::spawn(move || {
        let start = Instant::now();
        let r = parallel(&board, &limits, &table, &signal, threads);
        let ms = start.elapsed().as_millis();
        let nps = r.nodes as u128 * 1000 / ms.max(1);
        let pv =
            r.pv.iter()
                .map(ToString::to_string)
                .collect::<Vec<_>>()
                .join(" ");
        let score = if ucci {
            r.score.to_string()
        } else if r.score.abs() >= 99500 {
            format!("mate {}", r.score.signum() * ((100001 - r.score.abs()) / 2))
        } else {
            format!("cp {}", r.score)
        };
        println!(
            "info depth {} score {score} time {ms} nodes {} nps {nps} pv {pv}",
            r.depth, r.nodes
        );
        // Even a solved endgame must wait for stop under go infinite.
        if infinite {
            thread::park();
        }
        match r.best {
            Some(m) => println!("bestmove {m}"),
            None if ucci => println!("nobestmove"),
            None => println!("bestmove 0000"),
        }
        let _ = io::stdout().flush();
    });
    Job { stop, thread }
}

fn main() {
    let mut pos = position(&["startpos"]).unwrap();
    let mut cfg = Config {
        ucci: false,
        millis: false,
        eval: Eval::default(),
        threads: 1,
        hash: 16,
        table: Arc::new(Table::new(16)),
    };
    let mut job = None;
    let mut infinite = false;
    for line in io::stdin().lock().lines().map_while(Result::ok) {
        let args: Vec<_> = line.split_whitespace().collect();
        let Some((&cmd, tail)) = args.split_first() else {
            continue;
        };
        match cmd {
            "isready" => println!("readyok"),
            "uci" | "ucci" => {
                cfg.ucci = cmd == "ucci";
                cfg.identify();
            }
            "quit" => {
                finish(&mut job, true);
                if cfg.ucci {
                    println!("bye");
                }
                break;
            }
            "stop" => finish(&mut job, true),
            "position" | "banmoves" | "go" | "setoption" | "ucinewgame" => {
                finish(&mut job, true);
                match cmd {
                    "position" => match position(tail) {
                        Ok(p) => pos = p,
                        Err(e) => println!("info string invalid position {e}"),
                    },
                    "banmoves" => pos.banned = tail.iter().filter_map(|s| Move::parse(s)).collect(),
                    "setoption" => cfg.option(tail),
                    "ucinewgame" => cfg.reset(),
                    _ => {
                        infinite = tail.contains(&"infinite");
                        job = Some(start(&pos, &cfg, tail));
                    }
                }
            }
            _ => println!("info string unsupported command {cmd}"),
        }
        if io::stdout().flush().is_err() {
            break;
        }
    }
    finish(&mut job, infinite);
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn position_is_checked() {
        let p = position(&["startpos", "moves", "b0c2", "h9g7"]).unwrap();
        assert_eq!(p.previous.len(), 2);
        assert_eq!(p.board.side, 1);
        assert!(position(&["startpos", "moves", "b0b1"]).is_err());
        assert!(position(&["fen", "x", "b"]).is_err());
    }
}
