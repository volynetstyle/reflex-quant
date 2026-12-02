//! alien-signals-rs worker for the Quant comparison. One case per process:
//!   target/release/alien-rs-propagate 10x100
//! Prints {"ns":<median ns/iter>,"batch":<steps per batch>}.
//!
//! Graph and step are those of alien-signals-rs benches/propagate.rs. The
//! timing protocol is shared with ../quant.mjs and must stay identical to it.

use alien_signals::{Computed, Effect, Signal};
use std::cell::Cell;
use std::hint::black_box;
use std::rc::Rc;
use std::time::{Duration, Instant};

const WARMUP: Duration = Duration::from_millis(300);
const WARMUP_STEPS: u64 = 2000;
const BATCH: Duration = Duration::from_millis(10);
const BATCHES: usize = 21;

#[derive(Clone, Copy)]
enum SignalOrComputed {
    Signal(Signal<i32>),
    Computed(Computed<i32>),
}
impl SignalOrComputed {
    fn get(&self) -> i32 {
        match self {
            SignalOrComputed::Signal(s) => s.get(),
            SignalOrComputed::Computed(c) => c.get(),
        }
    }
}

fn main() {
    let arg = std::env::args().nth(1).expect("usage: alien-rs-propagate WxH");
    let (w, h) = arg.split_once('x').expect("case must be WxH");
    let (w, h): (usize, i32) = (w.parse().unwrap(), h.parse().unwrap());

    let src = Signal::new(1);
    let seen: Rc<Vec<Cell<i32>>> = Rc::new((0..w).map(|_| Cell::new(0)).collect());
    for i in 0..w {
        let mut last = SignalOrComputed::Signal(src);
        for _ in 0..h {
            let prev = last;
            last = SignalOrComputed::Computed(Computed::new(move |_| prev.get() + 1));
        }
        let seen = seen.clone();
        Effect::new(move || {
            seen[i].set(last.get());
        });
    }
    let step = || src.set(black_box(src.get() + 1));

    let mut steps = 0u64;
    let t0 = Instant::now();
    while steps < WARMUP_STEPS || t0.elapsed() < WARMUP {
        step();
        steps += 1;
    }

    let mut n: u64 = 1;
    loop {
        let a = Instant::now();
        for _ in 0..n {
            step();
        }
        if a.elapsed() >= BATCH {
            break;
        }
        n *= 2;
    }

    let mut samples = Vec::with_capacity(BATCHES);
    for _ in 0..BATCHES {
        let a = Instant::now();
        for _ in 0..n {
            step();
        }
        samples.push(a.elapsed().as_nanos() as f64 / n as f64);
    }

    let expected = src.get() + h;
    for (i, s) in seen.iter().enumerate() {
        assert_eq!(s.get(), expected, "{arg}: chain {i}");
    }

    samples.sort_by(|a, b| a.partial_cmp(b).unwrap());
    println!("{{\"ns\":{},\"batch\":{}}}", samples[BATCHES / 2], n);
}
