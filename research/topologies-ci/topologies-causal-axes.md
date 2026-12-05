Node v22.23.4 (V8 12.4.254.21-node.57), Intel(R) Xeon(R) 6975P-C x4, linux 7.0.0-1018-aws x64; 9 rounds; native-operations-v1; isolated-blocks-v2; seed 625341585
Quant 1.4.0 48bffcec718c72b67e851805b31a4afdf09181a8; Reflex bf71877; alien-signals 3.2.1.
Main baseline 25fbaa3971d09b3596f851abe5b29367cf73e56a.
CI run 47557695153.

Times are medians of process-round medians. Ratios pair the same round on this runner; below 1 means less time.
Intervals resample whole rounds, not batches. They describe this run's noise; they do not establish a ranking across CPUs or workloads.
No aggregate winner is selected. Verification checks observable results and callback counts for these workloads, not full semantic equivalence between libraries.

| scenario | quant | quant-main | reflex | alien | quant / quant-main (paired, 95% interval) | quant / reflex (paired, 95% interval) | quant / alien (paired, 95% interval) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| topo.kd.cutoff-k1 | 64.8 ns | 10.38 µs | 10.58 µs | 11.84 µs | 0.006 [0.006, 0.007] | 0.006 [0.006, 0.006] | 0.006 [0.005, 0.006] |
| topo.kd.cutoff-k2 | 10.35 µs | 10.73 µs | 11.24 µs | 12.11 µs | 0.981 [0.925, 1.074] | 0.966 [0.858, 1.036] | 0.902 [0.787, 0.987] |
| topo.kd.cutoff-k16 | 10.92 µs | 10.77 µs | 11.62 µs | 11.52 µs | 1.012 [0.973, 1.099] | 0.943 [0.918, 0.976] | 0.946 [0.766, 1.011] |
| topo.kd.cutoff-k256 | 15.75 µs | 15.73 µs | 16.81 µs | 24.85 µs | 1.038 [0.881, 1.103] | 0.960 [0.847, 1.024] | 0.654 [0.596, 0.669] |
| topo.kd.cutoff-k4096 | 97.83 µs | 95.30 µs | 134.94 µs | 148.53 µs | 1.030 [1.017, 1.036] | 0.720 [0.711, 0.790] | 0.658 [0.639, 0.668] |
| topo.kd.one-changes-k1 | 15.48 µs | 21.23 µs | 21.71 µs | 40.48 µs | 0.760 [0.711, 0.788] | 0.726 [0.701, 0.750] | 0.385 [0.376, 0.390] |
| topo.kd.one-changes-k2 | 18.92 µs | 18.00 µs | 18.10 µs | 36.52 µs | 1.032 [0.963, 1.066] | 1.052 [0.994, 1.088] | 0.508 [0.502, 0.527] |
| topo.diamonds-256 | 14.56 µs | 14.20 µs | 11.47 µs | 14.09 µs | 1.026 [1.015, 1.036] | 1.274 [1.235, 1.454] | 1.039 [0.998, 1.081] |
| topo.join-w2 | 11.30 µs | 11.40 µs | 7.73 µs | 12.03 µs | 1.005 [0.917, 1.050] | 1.461 [1.087, 1.716] | 0.915 [0.846, 1.101] |
| topo.join-w64 | 12.92 µs | 12.62 µs | 11.00 µs | 14.50 µs | 1.074 [0.897, 1.262] | 1.150 [1.014, 1.614] | 1.053 [0.789, 1.284] |
| topo.funnel-w64 | 1.01 µs | 14.47 µs | 8.60 µs | 13.64 µs | 0.070 [0.056, 0.092] | 0.117 [0.111, 0.122] | 0.075 [0.068, 0.084] |

Round ranges (min..max of process-round medians):

- topo.kd.cutoff-k1: quant 64.1 ns..66.9 ns, quant-main 9.64 µs..11.43 µs, reflex 8.54 µs..12.44 µs, alien 9.94 µs..13.29 µs
- topo.kd.cutoff-k2: quant 9.84 µs..14.31 µs, quant-main 9.40 µs..13.78 µs, reflex 10.25 µs..11.72 µs, alien 10.88 µs..15.01 µs
- topo.kd.cutoff-k16: quant 10.49 µs..12.13 µs, quant-main 9.74 µs..15.33 µs, reflex 10.75 µs..13.07 µs, alien 10.76 µs..15.77 µs
- topo.kd.cutoff-k256: quant 15.59 µs..17.35 µs, quant-main 14.64 µs..18.71 µs, reflex 16.13 µs..18.75 µs, alien 23.46 µs..27.70 µs
- topo.kd.cutoff-k4096: quant 96.91 µs..104.63 µs, quant-main 94.25 µs..95.66 µs, reflex 125.36 µs..138.19 µs, alien 147.30 µs..157.78 µs
- topo.kd.one-changes-k1: quant 15.15 µs..16.51 µs, quant-main 19.45 µs..21.89 µs, reflex 19.98 µs..24.34 µs, alien 39.46 µs..42.86 µs
- topo.kd.one-changes-k2: quant 17.74 µs..20.84 µs, quant-main 17.64 µs..19.44 µs, reflex 17.46 µs..18.98 µs, alien 35.85 µs..37.88 µs
- topo.diamonds-256: quant 14.27 µs..14.80 µs, quant-main 14.00 µs..14.34 µs, reflex 9.82 µs..11.98 µs, alien 11.93 µs..14.68 µs
- topo.join-w2: quant 9.63 µs..13.35 µs, quant-main 9.90 µs..13.02 µs, reflex 7.30 µs..9.69 µs, alien 9.17 µs..12.51 µs
- topo.join-w64: quant 10.83 µs..18.80 µs, quant-main 10.13 µs..17.50 µs, reflex 10.91 µs..12.23 µs, alien 12.21 µs..14.86 µs
- topo.funnel-w64: quant 1.01 µs..1.04 µs, quant-main 10.71 µs..18.78 µs, reflex 8.36 µs..10.38 µs, alien 12.19 µs..15.43 µs
