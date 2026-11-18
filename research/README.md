# Research

Reflex Quant is a high-performance, framework-agnostic JavaScript signals
library. These documents explain the contract-driven research behind its
implementation. For current product information and benchmark snapshots, see
the [README](../README.md), [benchmarks](https://volynetstyle.github.io/reflex-quant/benchmarks/)
and [alien-signals comparison](https://volynetstyle.github.io/reflex-quant/alien-signals-comparison/).

- [REPORT.md](REPORT.md) records the mechanism basis, evidence and provenance.
- [LOG.md](LOG.md) records witnesses, design decisions and implementation rationale.
- The dependency reorder report brings together the order bound, physical experiments, and decisions on candidate implementations. [REORDER-FINAL.md](REORDER-FINAL.md)
- [COST-MODEL.md](COST-MODEL.md) and [EDGE-CHURN.md](EDGE-CHURN.md) examine costs.
- [ENGINE-FEEDBACK.md](ENGINE-FEEDBACK.md) records V8 guard, deopt and inlining feedback and checked optimization hints.
- [ACCESS-AUDIT.md](ACCESS-AUDIT.md) records object-access reuse, callback boundaries, stable-read budgets and rejected hot-path reshapes.
- [WITNESS-AUDIT.md](WITNESS-AUDIT.md), [mutants.mjs](mutants.mjs) and [mutants.json](mutants.json) record and reproduce ablations.
- [HISTORY.md](HISTORY.md) and [HISTORY.html](HISTORY.html) show benchmark history.
- [versions/](versions/) contains archived intermediate implementations referred to by the design log; these are research artifacts, not the current runtime.
