Node v22.23.4 (V8 12.4.254.21-node.57), Intel(R) Xeon(R) 6975P-C x4, linux 7.0.0-1018-aws x64; 9 rounds; native-operations-v1; isolated-blocks-v2; seed 625341585
Quant 1.4.0 48bffcec718c72b67e851805b31a4afdf09181a8; Reflex bf71877; alien-signals 3.2.1.
Main baseline 25fbaa3971d09b3596f851abe5b29367cf73e56a.
CI run 47557695153.

Times are medians of process-round medians. Ratios pair the same round on this runner; below 1 means less time.
Intervals resample whole rounds, not batches. They describe this run's noise; they do not establish a ranking across CPUs or workloads.
No aggregate winner is selected. Verification checks observable results and callback counts for these workloads, not full semantic equivalence between libraries.

| scenario | quant | quant-main | reflex | alien | quant / quant-main (paired, 95% interval) | quant / reflex (paired, 95% interval) | quant / alien (paired, 95% interval) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| topo.form-typing | 73.6 ns | 1.37 µs | 1.68 µs | 1.61 µs | 0.054 [0.044, 0.059] | 0.044 [0.043, 0.047] | 0.048 [0.039, 0.053] |
| topo.form-autofill | 1.57 µs | 1.53 µs | 1.78 µs | 2.18 µs | 1.019 [0.923, 1.080] | 0.881 [0.807, 0.964] | 0.774 [0.701, 0.951] |
| topo.status-dashboard | 47.6 ns | 2.35 µs | 2.95 µs | 2.82 µs | 0.020 [0.019, 0.021] | 0.016 [0.016, 0.018] | 0.017 [0.011, 0.018] |
| topo.sum-dashboard | 3.85 µs | 3.65 µs | 3.79 µs | 9.03 µs | 1.004 [0.973, 1.092] | 0.967 [0.915, 1.061] | 0.424 [0.385, 0.447] |
| topo.sheet-edit | 173.16 µs | 170.45 µs | 176.89 µs | 195.25 µs | 1.016 [0.980, 1.054] | 0.980 [0.937, 0.984] | 0.887 [0.875, 0.905] |
| topo.sheet-absorbed | 67.64 µs | 73.70 µs | 64.79 µs | 65.77 µs | 0.916 [0.870, 0.921] | 1.044 [0.981, 1.076] | 1.020 [0.976, 1.032] |
| topo.store-selectors | 25.95 µs | 25.71 µs | 24.14 µs | 27.84 µs | 1.007 [0.992, 1.021] | 1.074 [1.048, 1.082] | 0.926 [0.921, 0.943] |
| topo.fine-store | 398.7 ns | 399.3 ns | 468.7 ns | 506.7 ns | 1.004 [0.973, 1.019] | 0.857 [0.846, 0.880] | 0.793 [0.777, 0.798] |
| topo.select-naive | 30.38 µs | 30.62 µs | 28.61 µs | 27.54 µs | 0.990 [0.971, 0.996] | 1.058 [1.049, 1.071] | 1.093 [1.072, 1.117] |
| topo.select-keyed | 59.7 ns | 59.9 ns | 112.8 ns | 78.3 ns | 0.996 [0.985, 1.037] | 0.533 [0.521, 0.550] | 0.763 [0.750, 0.792] |
| topo.keyed-projection-hub | 7.24 µs | 7.09 µs | 7.26 µs | 6.83 µs | 1.014 [0.986, 1.039] | 1.000 [0.965, 1.030] | 1.061 [0.988, 1.092] |
| topo.viewport-resize | 13.09 µs | 12.71 µs | 10.16 µs | 10.13 µs | 1.028 [1.022, 1.042] | 1.276 [1.210, 1.302] | 1.293 [1.197, 1.307] |
| topo.clock-frame | 10.86 µs | 10.69 µs | 10.45 µs | 10.30 µs | 1.007 [0.835, 1.025] | 1.035 [1.028, 1.053] | 1.062 [1.022, 1.093] |
| topo.theme-toggle | 29.40 µs | 29.69 µs | 29.28 µs | 32.61 µs | 0.990 [0.971, 1.008] | 1.008 [0.986, 1.034] | 0.912 [0.882, 0.921] |
| topo.list-pipeline | 21.23 µs | 21.18 µs | 21.29 µs | 21.29 µs | 1.004 [0.991, 1.012] | 0.994 [0.979, 1.014] | 0.998 [0.992, 1.012] |
| topo.profile-chain | 215.4 ns | 216.9 ns | 276.8 ns | 244.3 ns | 0.996 [0.977, 1.017] | 0.776 [0.769, 0.785] | 0.879 [0.870, 0.892] |

Round ranges (min..max of process-round medians):

- topo.form-typing: quant 72.8 ns..78.5 ns, quant-main 1.24 µs..2.12 µs, reflex 1.52 µs..1.82 µs, alien 1.32 µs..2.12 µs
- topo.form-autofill: quant 1.51 µs..1.71 µs, quant-main 1.46 µs..2.32 µs, reflex 1.62 µs..2.16 µs, alien 1.57 µs..2.30 µs
- topo.status-dashboard: quant 46.0 ns..48.6 ns, quant-main 2.29 µs..2.50 µs, reflex 2.61 µs..3.08 µs, alien 2.53 µs..4.65 µs
- topo.sum-dashboard: quant 3.34 µs..4.21 µs, quant-main 3.35 µs..4.08 µs, reflex 3.66 µs..4.28 µs, alien 8.97 µs..9.39 µs
- topo.sheet-edit: quant 167.69 µs..179.60 µs, quant-main 164.02 µs..184.82 µs, reflex 164.13 µs..194.53 µs, alien 192.72 µs..198.21 µs
- topo.sheet-absorbed: quant 65.61 µs..67.87 µs, quant-main 72.16 µs..79.82 µs, reflex 61.81 µs..68.68 µs, alien 65.06 µs..72.08 µs
- topo.store-selectors: quant 25.38 µs..27.03 µs, quant-main 25.41 µs..25.84 µs, reflex 23.94 µs..25.18 µs, alien 27.63 µs..28.09 µs
- topo.fine-store: quant 394.8 ns..413.1 ns, quant-main 391.2 ns..424.6 ns, reflex 454.6 ns..473.3 ns, alien 497.4 ns..514.5 ns
- topo.select-naive: quant 30.00 µs..30.62 µs, quant-main 30.08 µs..31.46 µs, reflex 28.00 µs..29.46 µs, alien 27.02 µs..30.96 µs
- topo.select-keyed: quant 58.5 ns..62.6 ns, quant-main 58.8 ns..62.7 ns, reflex 111.4 ns..116.2 ns, alien 78.1 ns..79.2 ns
- topo.keyed-projection-hub: quant 7.04 µs..7.54 µs, quant-main 6.98 µs..7.37 µs, reflex 6.86 µs..7.81 µs, alien 6.63 µs..7.58 µs
- topo.viewport-resize: quant 10.64 µs..13.21 µs, quant-main 10.76 µs..12.88 µs, reflex 9.96 µs..10.80 µs, alien 9.79 µs..11.03 µs
- topo.clock-frame: quant 10.68 µs..11.05 µs, quant-main 10.61 µs..12.91 µs, reflex 10.30 µs..10.57 µs, alien 10.04 µs..11.03 µs
- topo.theme-toggle: quant 29.07 µs..30.02 µs, quant-main 29.45 µs..30.34 µs, reflex 27.95 µs..30.44 µs, alien 31.77 µs..33.09 µs
- topo.list-pipeline: quant 20.91 µs..21.59 µs, quant-main 20.82 µs..21.39 µs, reflex 21.04 µs..22.03 µs, alien 20.98 µs..21.34 µs
- topo.profile-chain: quant 214.5 ns..217.0 ns, quant-main 211.8 ns..221.1 ns, reflex 272.5 ns..281.8 ns, alien 239.1 ns..250.5 ns
