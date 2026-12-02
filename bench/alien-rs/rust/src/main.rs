//! alien-signals-rs worker: one scenario of the `alien-rs` suite in one fresh
//! process, under the protocol of bench/worker.mjs and bench/protocol.mjs.
//!
//!   alien-rs-propagate <scenario-id> [--verify]
//!
//! Every scenario mirrors bench/scenarios.mjs or bench/alien-rs/scenarios.mjs:
//! same graph, same step, same returned value. --verify hashes the same
//! 24-byte records (f64 result, f64 computed callbacks, f64 effect callbacks
//! per step) with SHA-256, so its digest must equal Quant's. Callback
//! counting is a type parameter: the timed build of a scenario contains none
//! of it.

use alien_signals::{Computed, Effect, Signal, end_batch, start_batch};
use sha2::{Digest, Sha256};
use std::cell::Cell;
use std::hint::black_box;
use std::rc::Rc;
use std::time::{Duration, Instant};

// bench/protocol.mjs TIMING and VERIFY_STEPS.
const WARMUP: Duration = Duration::from_millis(300);
const WARMUP_STEPS: i64 = 2000;
const TARGET_BATCH: Duration = Duration::from_millis(10);
const BATCHES: usize = 21;
const VERIFY_STEPS: usize = 512;

// ------------------------------------------------------------- counting

trait Probe: 'static {
    fn computed();
    fn effect();
}
struct Off;
impl Probe for Off {
    #[inline(always)]
    fn computed() {}
    #[inline(always)]
    fn effect() {}
}
thread_local! {
    static WORK: (Cell<u64>, Cell<u64>) = const { (Cell::new(0), Cell::new(0)) };
}
struct On;
impl Probe for On {
    fn computed() {
        WORK.with(|w| w.0.set(w.0.get() + 1));
    }
    fn effect() {
        WORK.with(|w| w.1.set(w.1.get() + 1));
    }
}
fn work() -> (u64, u64) {
    WORK.with(|w| (w.0.get(), w.1.get()))
}

fn computed<P: Probe, T: Clone + PartialEq + 'static>(f: impl Fn() -> T + 'static) -> Computed<T> {
    Computed::new(move |_| {
        P::computed();
        f()
    })
}
fn effect<P: Probe>(f: impl Fn() + 'static) -> Effect {
    Effect::new(move || {
        P::effect();
        f()
    })
}

// ------------------------------------------------------------- helpers

type Sig = Signal<i64>;
type Comp = Computed<i64>;

fn signals(n: usize) -> Rc<Vec<Sig>> {
    Rc::new((0..n).map(|i| Signal::new(i as i64)).collect())
}
fn range(n: usize) -> Vec<usize> {
    (0..n).collect()
}
fn sum_signals(nodes: &[Sig], order: &[usize]) -> i64 {
    let mut t = 0;
    for &k in order {
        t += nodes[k].get();
    }
    t
}
fn sum_computeds(nodes: &[Comp], order: &[usize]) -> i64 {
    let mut t = 0;
    for &k in order {
        t += nodes[k].get();
    }
    t
}

/// bench/scenarios.mjs permutation: the same LCG and Fisher-Yates walk.
fn permutation(n: usize, seed: u32) -> Vec<usize> {
    let mut order = range(n);
    let mut s = if seed == 0 { 1 } else { seed };
    for i in (1..n).rev() {
        s = s.wrapping_mul(1664525).wrapping_add(1013904223);
        let j = (s % (i as u32 + 1)) as usize;
        order.swap(i, j);
    }
    order
}

/// bench/scenarios.mjs ordered: reads `nodes` in `orders[(tick + salt) % len]`.
fn ordered<P: Probe>(nodes: Rc<Vec<Sig>>, orders: Rc<Vec<Vec<usize>>>, tick: Sig, salt: i64) -> Comp {
    computed::<P, _>(move || {
        let o = &orders[((tick.get() + salt) % orders.len() as i64) as usize];
        sum_signals(&nodes, o)
    })
}

fn sum_all(cs: &[Comp]) -> i64 {
    let mut t = 0;
    for c in cs {
        t += c.get();
    }
    t
}

// ------------------------------------------------------------- scenarios
// Each returns the measured step; setup happens before it is returned.

fn read_clean<P: Probe>() -> impl FnMut(i64) -> f64 {
    let s = Signal::new(3i64);
    let c = computed::<P, _>(move || s.get() * 2);
    c.get();
    move |_| {
        let mut t = 0i64;
        for _ in 0..1000 {
            t += black_box(c).get();
        }
        t as f64
    }
}

fn chain_100<P: Probe>() -> impl FnMut(i64) -> f64 {
    let s = Signal::new(0i64);
    let mut node = computed::<P, _>(move || s.get() + 1);
    for _ in 1..100 {
        let prev = node;
        node = computed::<P, _>(move || prev.get() + 1);
    }
    let out = Rc::new(Cell::new(0i64));
    let (o, leaf) = (out.clone(), node);
    effect::<P>(move || o.set(leaf.get()));
    move |i| {
        s.set(i);
        out.get() as f64
    }
}

fn stable_wide<P: Probe, const N: usize>() -> impl FnMut(i64) -> f64 {
    let ps = signals(N);
    let order = range(N);
    let p = ps.clone();
    let c = computed::<P, _>(move || sum_signals(&p, &order));
    c.get();
    move |i| {
        ps[(i as usize) & (N - 1)].set(-i);
        c.get() as f64
    }
}

fn diamond_8x8<P: Probe>() -> impl FnMut(i64) -> f64 {
    let s = Signal::new(0i64);
    let mut layer: Rc<Vec<Comp>> = Rc::new((0..8).map(|k| computed::<P, _>(move || s.get() + k)).collect());
    for _ in 1..8 {
        let prev = layer.clone();
        layer = Rc::new(
            (0..8)
                .map(|k| {
                    let prev = prev.clone();
                    computed::<P, _>(move || prev[k].get() + prev[(k + 1) & 7].get())
                })
                .collect(),
        );
    }
    let order = range(8);
    let sink = computed::<P, _>(move || sum_computeds(&layer, &order));
    sink.get();
    move |i| {
        s.set(i & 0xffff);
        sink.get() as f64
    }
}

fn fan_in_1024<P: Probe>() -> impl FnMut(i64) -> f64 {
    let ps = signals(1024);
    let order = range(1024);
    let out = Rc::new(Cell::new(0i64));
    let (o, p) = (out.clone(), ps.clone());
    effect::<P>(move || o.set(sum_signals(&p, &order)));
    move |i| {
        ps[((i * 7) & 1023) as usize].set(-i);
        out.get() as f64
    }
}

fn fan_out_effects<P: Probe>() -> impl FnMut(i64) -> f64 {
    let s = Signal::new(0i64);
    let out = Rc::new(Cell::new(0i64));
    for _ in 0..1000 {
        let o = out.clone();
        effect::<P>(move || o.set((o.get() + s.get()) & 0x3fffffff));
    }
    move |i| {
        s.set(i);
        out.get() as f64
    }
}

fn fan_out_computeds<P: Probe>() -> impl FnMut(i64) -> f64 {
    let s = Signal::new(0i64);
    let cs: Rc<Vec<Comp>> = Rc::new((0..1000).map(|k| computed::<P, _>(move || s.get() + k)).collect());
    let order = range(1000);
    let out = Rc::new(Cell::new(0i64));
    let o = out.clone();
    effect::<P>(move || o.set(sum_computeds(&cs, &order)));
    move |i| {
        s.set(i);
        out.get() as f64
    }
}

fn branch_switch<P: Probe>() -> impl FnMut(i64) -> f64 {
    let cond = Signal::new(true);
    let a = signals(100);
    let b: Rc<Vec<Sig>> = Rc::new((0..100).map(|k| Signal::new(-(k as i64))).collect());
    let cs: Rc<Vec<Comp>> = Rc::new(
        (0..100)
            .map(|k| {
                let (a, b) = (a.clone(), b.clone());
                computed::<P, _>(move || if cond.get() { a[k].get() } else { b[k].get() })
            })
            .collect(),
    );
    let order = range(100);
    let out = Rc::new(Cell::new(0i64));
    let o = out.clone();
    effect::<P>(move || o.set(sum_computeds(&cs, &order)));
    move |i| {
        cond.set((i & 1) == 0);
        out.get() as f64
    }
}

/// One `ordered` consumer over `n` sources; the step writes tick and reads it.
fn one_ordered<P: Probe>(n: usize, orders: Vec<Vec<usize>>) -> impl FnMut(i64) -> f64 {
    let ps = signals(n);
    let tick = Signal::new(0i64);
    let c = ordered::<P>(ps, Rc::new(orders), tick, 0);
    c.get();
    move |i| {
        tick.set(i);
        c.get() as f64
    }
}

/// `count` ordered consumers (salt `salted ? j : 0`); the step sums them all.
fn many_ordered<P: Probe>(n: usize, orders: Vec<Vec<usize>>, count: usize, salted: bool) -> impl FnMut(i64) -> f64 {
    let ps = signals(n);
    let orders = Rc::new(orders);
    let tick = Signal::new(0i64);
    let cs: Vec<Comp> = (0..count)
        .map(|j| ordered::<P>(ps.clone(), orders.clone(), tick, if salted { j as i64 } else { 0 }))
        .collect();
    for c in &cs {
        c.get();
    }
    move |i| {
        tick.set(i);
        sum_all(&cs) as f64
    }
}

fn insert_one_256<P: Probe>() -> impl FnMut(i64) -> f64 {
    let plain = range(256);
    let edited: Vec<usize> = (0..128).chain([256]).chain(128..256).collect();
    one_ordered::<P>(257, vec![plain, edited])
}

fn reverse_8<P: Probe>() -> impl FnMut(i64) -> f64 {
    one_ordered::<P>(8, vec![range(8), range(8).into_iter().rev().collect()])
}

fn rotate_256<P: Probe>() -> impl FnMut(i64) -> f64 {
    let orders = (0..256).map(|r| (0..256).map(|k| (k + r) & 255).collect()).collect();
    one_ordered::<P>(256, orders)
}

fn value_sort<P: Probe>() -> impl FnMut(i64) -> f64 {
    let n = 256;
    let mut orders = Vec::new();
    let mut ranks = range(n);
    for k in 0..64 {
        ranks = ranks.clone();
        let at = (k * 37) % (n - 1);
        ranks.swap(at, at + 1);
        orders.push(ranks.clone());
    }
    many_ordered::<P>(n, orders, 32, false)
}

fn replace_half<P: Probe>() -> impl FnMut(i64) -> f64 {
    let even = range(256);
    let odd = (0..128).chain(256..384).collect();
    one_ordered::<P>(384, vec![even, odd])
}

fn shared_chaotic<P: Probe>() -> impl FnMut(i64) -> f64 {
    let orders = (0..16).map(|k| permutation(64, 0x9e3779b9u32.wrapping_add(k))).collect();
    many_ordered::<P>(64, orders, 32, true)
}

fn long_reorder<P: Probe>() -> impl FnMut(i64) -> f64 {
    let orders = (0..16).map(|k| permutation(256, 1234 + k)).collect();
    one_ordered::<P>(256, orders)
}

fn batch_writes<P: Probe>() -> impl FnMut(i64) -> f64 {
    let ps = signals(32);
    let order = range(32);
    let out = Rc::new(Cell::new(0i64));
    let (o, p) = (out.clone(), ps.clone());
    effect::<P>(move || o.set(sum_signals(&p, &order)));
    move |i| {
        start_batch();
        for k in 0..32 {
            ps[k].set(i + k as i64);
        }
        end_batch();
        out.get() as f64
    }
}

fn mount_100<P: Probe>() -> impl FnMut(i64) -> f64 {
    let ps = signals(4);
    let order = Rc::new(range(4));
    move |_| {
        let out = Rc::new(Cell::new(0i64));
        let mut stops = Vec::new();
        for _ in 0..100 {
            let (o, p, ord) = (out.clone(), ps.clone(), order.clone());
            stops.push(effect::<P>(move || o.set((o.get() + sum_signals(&p, &ord)) & 0x3fffffff)));
        }
        for stop in stops {
            stop.dispose();
        }
        out.get() as f64
    }
}

#[derive(Clone, Copy)]
enum Node {
    Signal(Sig),
    Computed(Comp),
}
impl Node {
    #[inline]
    fn get(&self) -> i64 {
        match self {
            Node::Signal(s) => s.get(),
            Node::Computed(c) => c.get(),
        }
    }
}

/// bench/alien-rs/scenarios.mjs propagate, i.e. alien-signals-rs benches/propagate.rs.
fn propagate<P: Probe>(w: usize, h: usize) -> impl FnMut(i64) -> f64 {
    let src = Signal::new(1i64);
    let seen: Rc<Vec<Cell<i64>>> = Rc::new((0..w).map(|_| Cell::new(0)).collect());
    for k in 0..w {
        let mut last = Node::Signal(src);
        for _ in 0..h {
            let prev = last;
            last = Node::Computed(computed::<P, _>(move || prev.get() + 1));
        }
        let seen = seen.clone();
        effect::<P>(move || seen[k].set(last.get()));
    }
    move |_| {
        src.set(src.get() + 1);
        seen[w - 1].get() as f64
    }
}

// ------------------------------------------------------------- protocol

/// bench/protocol.mjs fold: (Math.imul(acc, 31) + (value | 0)) | 0.
#[inline(always)]
fn fold(acc: i32, value: f64) -> i32 {
    acc.wrapping_mul(31).wrapping_add(value as i64 as i32)
}

fn finite(id: &str, i: i64, v: f64) -> f64 {
    assert!(v.is_finite(), "{id}: non-finite result at step {i}: {v}");
    v
}

/// bench/worker.mjs timing, step for step.
fn measure(id: &str, mut step: impl FnMut(i64) -> f64) -> String {
    let mut checksum: i32 = 7;
    for i in 1..=64 {
        checksum = fold(checksum, finite(id, i, step(i)));
    }
    let mut sink: i32 = 0;
    let mut i: i64 = 65;
    let warmup_start = Instant::now();
    while warmup_start.elapsed() < WARMUP || i < WARMUP_STEPS + 65 {
        for _ in 0..64 {
            sink = fold(sink, step(i));
            i += 1;
        }
    }
    let warmup_steps = i - 65;
    let warmup_ns = warmup_start.elapsed().as_nanos();
    let mut batch: u64 = 1;
    loop {
        let t = Instant::now();
        for _ in 0..batch {
            sink = fold(sink, step(i));
            i += 1;
        }
        if t.elapsed() > TARGET_BATCH || batch >= 1 << 24 {
            break;
        }
        batch *= 2;
    }
    let mut samples = Vec::with_capacity(BATCHES);
    for _ in 0..BATCHES {
        let t = Instant::now();
        for _ in 0..batch {
            sink = fold(sink, step(i));
            i += 1;
        }
        samples.push(t.elapsed().as_nanos() as f64 / batch as f64);
    }
    let mut sorted = samples.clone();
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let list = samples.iter().map(|s| s.to_string()).collect::<Vec<_>>().join(",");
    format!(
        "{{\"id\":\"{id}\",\"runtime\":\"alien-rs\",\"checksum\":{checksum},\"nsPerStep\":{},\"q1\":{},\"q3\":{},\"batch\":{batch},\"samples\":[{list}],\"warmup\":{{\"steps\":{warmup_steps},\"elapsedNs\":{warmup_ns}}},\"steps\":{},\"sink\":{}}}",
        sorted[10],
        sorted[5],
        sorted[15],
        BATCHES as u64 * batch,
        sink & 1
    )
}

/// bench/protocol.mjs verifyScenario: the same records and digest.
fn verify(id: &str, steps: usize, mut step: impl FnMut(i64) -> f64) -> String {
    let mut hash = Sha256::new();
    let mut checksum: i32 = 7;
    let (mut computed, mut effect) = work();
    for i in 1..=steps as i64 {
        let value = finite(id, i, step(i));
        let (c, e) = work();
        hash.update(value.to_le_bytes());
        hash.update(((c - computed) as f64).to_le_bytes());
        hash.update(((e - effect) as f64).to_le_bytes());
        computed = c;
        effect = e;
        if i <= 64 {
            checksum = fold(checksum, value);
        }
    }
    let digest: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
    let (c, e) = work();
    format!(
        "{{\"id\":\"{id}\",\"runtime\":\"alien-rs\",\"checksum\":{checksum},\"verification\":{{\"steps\":{steps},\"digest\":\"{digest}\",\"work\":{{\"computed\":{c},\"effect\":{e}}}}}}}"
    )
}

macro_rules! dispatch {
    ($id:expr, $verify:expr, { $($name:literal $(@ $steps:literal)? => $f:ident $(::<$($g:tt),*>)? $(($($a:expr),*))?),* $(,)? }) => {
        match $id {
            $($name => {
                let steps: usize = VERIFY_STEPS $(.max($steps))?;
                if $verify {
                    verify($id, steps, $f::<On $($(, $g)*)?>($($($a),*)?))
                } else {
                    measure($id, $f::<Off $($(, $g)*)?>($($($a),*)?))
                }
            })*
            _ => propagate_case($id, $verify),
        }
    };
}

fn propagate_case(id: &str, verify_mode: bool) -> String {
    let (w, h) = id
        .strip_prefix("propagate.")
        .and_then(|c| c.split_once('x'))
        .map(|(w, h)| (w.parse::<usize>().unwrap(), h.parse::<usize>().unwrap()))
        .unwrap_or_else(|| panic!("unknown scenario {id}"));
    if verify_mode { verify(id, VERIFY_STEPS, propagate::<On>(w, h)) } else { measure(id, propagate::<Off>(w, h)) }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let id = args.first().expect("usage: alien-rs-propagate <scenario-id> [--verify]").as_str();
    let verify_mode = args.iter().any(|a| a == "--verify");
    let line = dispatch!(id, verify_mode, {
        "static.read-clean" => read_clean,
        "static.chain-100" => chain_100,
        "stable.wide-8" => stable_wide::<8>,
        "stable.wide-256" => stable_wide::<256>,
        "diamond.8x8" => diamond_8x8,
        "fan-in.1024" @ 2048 => fan_in_1024,
        "fan-out.effects-1000" => fan_out_effects,
        "fan-out.computeds-1000" => fan_out_computeds,
        "branch.switch-100" => branch_switch,
        "edit.insert-one-256" => insert_one_256,
        "reorder.reverse-8" => reverse_8,
        "reorder.rotate-256" => rotate_256,
        "value-sort.256x32" => value_sort,
        "replace-half.256" => replace_half,
        "shared-chaotic.64x32" => shared_chaotic,
        "long-reorder.256" => long_reorder,
        "batch.writes-32" => batch_writes,
        "lifecycle.mount-100" => mount_100,
    });
    println!("{line}");
}
