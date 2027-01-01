//! A bucket occupies one cache line. Scores include mate distance relative
//! to the stored position. The key includes the side to move and evaluator.
use crate::board::Move;
use std::sync::atomic::{AtomicU64, Ordering};

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum Bound {
    Exact = 1,
    Lower,
    Upper,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) struct Entry {
    pub best: Move,
    pub score: i32,
    pub depth: u8,
    pub bound: Bound,
}

// 14 bits of move, 18 of signed score, 7 of depth, 2 of bound,
// one write-in-progress bit, then a 22-bit sequence counter.
const BUSY: u64 = 1 << 41;
const GENERATION: u64 = BUSY * 2;

impl Entry {
    fn pack(self) -> u64 {
        debug_assert!((-131072..131072).contains(&self.score));
        debug_assert!(self.depth < 128);
        self.best.from as u64
            | ((self.best.to as u64) << 7)
            | (((self.score as u64) & 0x3ffff) << 14)
            | ((self.depth as u64) << 32)
            | ((self.bound as u64) << 39)
    }

    fn unpack(bits: u64) -> Self {
        Self {
            best: Move {
                from: (bits & 127) as u8,
                to: ((bits >> 7) & 127) as u8,
            },
            score: (bits as i32) >> 14,
            depth: ((bits >> 32) & 127) as u8,
            bound: match (bits >> 39) & 3 {
                1 => Bound::Exact,
                2 => Bound::Lower,
                _ => Bound::Upper,
            },
        }
    }
}

#[derive(Default)]
struct Slot {
    key: AtomicU64,
    data: AtomicU64,
}

impl Slot {
    // A competing writer is a cache miss. A reader never waits for a writer
    // and checks both the 64-bit key and the version across its read.
    fn read(&self) -> Option<(u64, u64)> {
        let bits = self.data.load(Ordering::Acquire);
        if bits & BUSY != 0 {
            return None;
        }
        let key = self.key.load(Ordering::Acquire);
        (self.data.load(Ordering::Acquire) == bits).then_some((key, bits))
    }

    fn write(&self, old: u64, key: u64, entry: Entry) {
        if self
            .data
            .compare_exchange(old, old | BUSY, Ordering::AcqRel, Ordering::Relaxed)
            .is_err()
        {
            return;
        }
        let next = old.wrapping_add(GENERATION) & !(GENERATION - 1);
        self.key.store(key, Ordering::Release);
        self.data.store(next | entry.pack(), Ordering::Release);
    }
}

#[repr(align(64))]
#[derive(Default)]
struct Bucket([Slot; 4]);

pub struct Table(Vec<Bucket>);

impl Table {
    /// Hash memory in MiB. Zero disables the table.
    pub fn new(mb: usize) -> Self {
        let size = mb * (1024 * 1024 / size_of::<Bucket>());
        let mut buckets = Vec::with_capacity(size);
        buckets.resize_with(size, Bucket::default);
        Self(buckets)
    }

    fn bucket(&self, key: u64) -> Option<&Bucket> {
        // Multiply-high range reduction, including non-power-of-two sizes.
        self.0
            .get((((key >> 32) * self.0.len() as u64) >> 32) as usize)
    }

    pub(crate) fn probe(&self, key: u64) -> Option<Entry> {
        for slot in &self.bucket(key)?.0 {
            if let Some((k, bits)) = slot.read() {
                if key == k && bits != 0 {
                    return Some(Entry::unpack(bits));
                }
            }
        }
        None
    }

    pub(crate) fn store(&self, key: u64, entry: Entry) {
        let Some(bucket) = self.bucket(key) else {
            return;
        };
        let mut victim = None;
        let mut minimum = u16::MAX;
        for slot in &bucket.0 {
            let Some((k, bits)) = slot.read() else {
                continue;
            };
            if bits == 0 {
                slot.write(bits, key, entry);
                return;
            }
            let old = Entry::unpack(bits);
            if k == key {
                if old.depth <= entry.depth {
                    slot.write(bits, key, entry);
                }
                return;
            }
            // Prefer to retain exact bounds at equal depth.
            let quality = 2 * old.depth as u16 + u16::from(old.bound == Bound::Exact);
            if quality < minimum && old.depth <= entry.depth {
                victim = Some((slot, bits));
                minimum = quality;
            }
        }
        if let Some((slot, bits)) = victim {
            slot.write(bits, key, entry);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn data(score: i32) -> Entry {
        Entry {
            score,
            depth: 64,
            best: Move { from: 89, to: 76 },
            bound: Bound::Lower,
        }
    }

    #[test]
    fn colliding_keys_and_signed_mates() {
        let table = Table::new(1);
        assert_eq!(size_of::<Bucket>(), 64);
        assert_eq!(table.probe(0), None);
        for (i, score) in [-100000, -1, 0, 100000].into_iter().enumerate() {
            table.store(i as u64, data(score));
        }
        table.store(
            0,
            Entry {
                depth: 63,
                ..data(0)
            },
        );
        table.store(
            4,
            Entry {
                depth: 63,
                ..data(0)
            },
        );
        assert_eq!(table.probe(4), None);
        for (i, score) in [-100000, -1, 0, 100000].into_iter().enumerate() {
            assert_eq!(table.probe(i as u64), Some(data(score)));
        }
        table.store(4, data(9));
        assert_eq!(table.probe(4), Some(data(9)));
    }

    #[test]
    fn concurrent_replacements_preserve_key_and_payload() {
        let table = Table::new(1);
        std::thread::scope(|s| {
            for t in 0..4 {
                let table = &table;
                s.spawn(move || {
                    for i in 0..10_000 {
                        let key = (i + t * 17) % 97;
                        table.store(key, data(-(key as i32)));
                        if let Some(e) = table.probe(key) {
                            assert_eq!(e, data(-(key as i32)));
                        }
                    }
                });
            }
        });
    }
}
