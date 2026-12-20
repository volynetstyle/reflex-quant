Node v22.23.4 (V8 12.4.254.21-node.57), AMD EPYC 7763 64-Core Processor x4, linux 7.0.0-1020-azure x64; 9 rounds; native-operations-v1; isolated-blocks-v2; seed 625341585
Quant 1.4.0 48bffcec718c72b67e851805b31a4afdf09181a8; Reflex bf71877; alien-signals 3.2.1.
Main baseline 48bffcec718c72b67e851805b31a4afdf09181a8.
CI run 47557695153.

Times are medians of process-round medians. Ratios pair the same round on this runner; below 1 means less time.
Intervals resample whole rounds, not batches. They describe this run's noise; they do not establish a ranking across CPUs or workloads.
No aggregate winner is selected. Verification checks observable results and callback counts for these workloads, not full semantic equivalence between libraries.

| scenario | quant | quant-main | reflex | alien | quant / quant-main (paired, 95% interval) | quant / reflex (paired, 95% interval) | quant / alien (paired, 95% interval) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| topo.kd.cutoff-k1 | 102.5 ns | 102.9 ns | 14.76 µs | 22.25 µs | 1.000 [0.932, 1.030] | 0.007 [0.006, 0.008] | 0.005 [0.004, 0.006] |
| topo.kd.cutoff-k2 | 19.87 µs | 17.66 µs | 15.29 µs | 24.50 µs | 1.088 [0.957, 1.207] | 1.272 [1.059, 1.526] | 0.855 [0.731, 0.950] |
| topo.kd.cutoff-k16 | 17.95 µs | 19.62 µs | 17.28 µs | 25.44 µs | 0.840 [0.559, 1.275] | 1.010 [0.865, 1.261] | 0.706 [0.615, 0.801] |
| topo.kd.cutoff-k256 | 31.04 µs | 29.75 µs | 26.91 µs | 43.17 µs | 1.099 [0.858, 1.349] | 1.198 [1.038, 1.309] | 0.758 [0.642, 0.859] |
| topo.kd.cutoff-k4096 | 148.26 µs | 147.10 µs | 211.59 µs | 242.46 µs | 1.008 [0.987, 1.032] | 0.698 [0.693, 0.718] | 0.611 [0.589, 0.634] |
| topo.kd.one-changes-k1 | 27.85 µs | 28.20 µs | 34.54 µs | 66.40 µs | 0.986 [0.892, 1.085] | 0.808 [0.782, 0.881] | 0.424 [0.409, 0.463] |
| topo.kd.one-changes-k2 | 31.48 µs | 31.68 µs | 30.73 µs | 59.95 µs | 0.999 [0.947, 1.022] | 1.056 [0.945, 1.083] | 0.522 [0.504, 0.550] |
| topo.diamonds-256 | 14.54 µs | 14.25 µs | 14.70 µs | 16.23 µs | 1.009 [0.942, 1.146] | 0.990 [0.936, 1.163] | 0.941 [0.836, 0.992] |
| topo.join-w2 | 12.86 µs | 12.81 µs | 12.59 µs | 15.49 µs | 1.042 [0.840, 1.167] | 0.987 [0.940, 1.138] | 0.838 [0.777, 0.885] |
| topo.join-w64 | 16.46 µs | 15.96 µs | 12.48 µs | 20.02 µs | 0.960 [0.772, 1.245] | 1.309 [1.127, 1.550] | 0.825 [0.704, 0.929] |
| topo.funnel-w64 | 1.46 µs | 1.42 µs | 13.07 µs | 20.32 µs | 1.008 [0.997, 1.040] | 0.109 [0.090, 0.125] | 0.071 [0.069, 0.083] |
| topo.form-typing | 126.9 ns | 124.8 ns | 1.58 µs | 2.49 µs | 1.001 [0.959, 1.052] | 0.082 [0.072, 0.093] | 0.051 [0.048, 0.063] |
| topo.form-autofill | 2.19 µs | 2.08 µs | 1.97 µs | 2.79 µs | 1.040 [0.995, 1.114] | 1.054 [1.036, 1.241] | 0.859 [0.713, 0.901] |
| topo.status-dashboard | 73.4 ns | 78.6 ns | 3.81 µs | 3.55 µs | 0.960 [0.886, 1.012] | 0.020 [0.014, 0.028] | 0.021 [0.020, 0.022] |
| topo.sum-dashboard | 5.30 µs | 5.28 µs | 5.89 µs | 13.89 µs | 1.002 [0.952, 1.070] | 0.897 [0.868, 0.934] | 0.380 [0.371, 0.393] |
| topo.sheet-edit | 270.85 µs | 272.01 µs | 269.30 µs | 296.32 µs | 0.983 [0.972, 1.060] | 1.006 [0.959, 1.053] | 0.929 [0.858, 0.962] |
| topo.sheet-absorbed | 93.77 µs | 94.69 µs | 87.18 µs | 92.83 µs | 0.991 [0.956, 1.012] | 1.076 [1.055, 1.091] | 1.011 [0.995, 1.026] |
| topo.store-selectors | 41.08 µs | 41.89 µs | 39.36 µs | 43.52 µs | 0.992 [0.965, 1.049] | 1.064 [1.004, 1.091] | 0.952 [0.921, 0.978] |
| topo.fine-store | 550.5 ns | 535.3 ns | 661.8 ns | 746.0 ns | 1.020 [0.972, 1.053] | 0.827 [0.801, 0.849] | 0.737 [0.709, 0.754] |
| topo.select-naive | 52.73 µs | 52.97 µs | 46.88 µs | 45.38 µs | 0.993 [0.967, 1.027] | 1.118 [1.072, 1.182] | 1.171 [1.100, 1.189] |
| topo.select-keyed | 99.2 ns | 98.0 ns | 192.1 ns | 127.6 ns | 1.000 [0.957, 1.264] | 0.504 [0.492, 0.571] | 0.789 [0.743, 0.900] |
| topo.keyed-projection-hub | 10.23 µs | 10.29 µs | 10.11 µs | 9.86 µs | 1.004 [0.987, 1.016] | 1.012 [0.991, 1.021] | 1.031 [1.009, 1.051] |
| topo.viewport-resize | 15.74 µs | 15.94 µs | 14.42 µs | 15.11 µs | 1.017 [0.914, 1.047] | 1.074 [1.038, 1.151] | 1.055 [0.950, 1.118] |
| topo.clock-frame | 14.53 µs | 14.57 µs | 14.25 µs | 15.35 µs | 1.006 [0.955, 1.023] | 1.026 [0.948, 1.044] | 0.960 [0.920, 0.993] |
| topo.theme-toggle | 45.53 µs | 45.13 µs | 44.48 µs | 44.61 µs | 1.005 [0.988, 1.026] | 1.026 [0.985, 1.063] | 1.008 [0.978, 1.057] |
| topo.list-pipeline | 31.21 µs | 31.13 µs | 31.36 µs | 31.55 µs | 1.000 [0.995, 1.015] | 0.991 [0.974, 1.013] | 0.980 [0.973, 0.989] |
| topo.profile-chain | 367.4 ns | 369.2 ns | 471.7 ns | 406.8 ns | 0.998 [0.941, 1.033] | 0.782 [0.734, 0.798] | 0.889 [0.870, 0.918] |

Round ranges (min..max of process-round medians):

- topo.kd.cutoff-k1: quant 100.7 ns..115.4 ns, quant-main 100.6 ns..115.3 ns, reflex 11.63 µs..26.38 µs, alien 19.28 µs..24.26 µs
- topo.kd.cutoff-k2: quant 16.48 µs..21.39 µs, quant-main 15.46 µs..21.59 µs, reflex 12.78 µs..19.82 µs, alien 19.44 µs..26.69 µs
- topo.kd.cutoff-k16: quant 14.98 µs..21.41 µs, quant-main 16.24 µs..30.80 µs, reflex 14.44 µs..21.53 µs, alien 21.78 µs..28.30 µs
- topo.kd.cutoff-k256: quant 28.29 µs..40.12 µs, quant-main 25.63 µs..34.03 µs, reflex 24.50 µs..31.63 µs, alien 39.52 µs..48.36 µs
- topo.kd.cutoff-k4096: quant 145.94 µs..158.62 µs, quant-main 146.21 µs..150.00 µs, reflex 205.37 µs..222.49 µs, alien 230.37 µs..255.88 µs
- topo.kd.one-changes-k1: quant 27.20 µs..30.32 µs, quant-main 26.60 µs..38.01 µs, reflex 32.78 µs..42.16 µs, alien 63.90 µs..68.46 µs
- topo.kd.one-changes-k2: quant 30.72 µs..33.41 µs, quant-main 30.65 µs..35.81 µs, reflex 29.02 µs..33.33 µs, alien 58.85 µs..62.52 µs
- topo.diamonds-256: quant 13.57 µs..16.86 µs, quant-main 13.71 µs..15.57 µs, reflex 13.04 µs..15.56 µs, alien 14.44 µs..17.06 µs
- topo.join-w2: quant 11.92 µs..15.09 µs, quant-main 11.50 µs..15.07 µs, reflex 9.91 µs..16.10 µs, alien 15.34 µs..15.76 µs
- topo.join-w64: quant 14.60 µs..20.78 µs, quant-main 13.88 µs..22.28 µs, reflex 11.25 µs..15.75 µs, alien 16.93 µs..26.45 µs
- topo.funnel-w64: quant 1.41 µs..1.48 µs, quant-main 1.42 µs..1.46 µs, reflex 11.45 µs..17.56 µs, alien 17.10 µs..26.05 µs
- topo.form-typing: quant 119.8 ns..131.5 ns, quant-main 117.5 ns..134.2 ns, reflex 1.36 µs..1.83 µs, alien 2.07 µs..2.79 µs
- topo.form-autofill: quant 2.08 µs..2.40 µs, quant-main 2.00 µs..2.23 µs, reflex 1.83 µs..2.77 µs, alien 2.37 µs..3.09 µs
- topo.status-dashboard: quant 71.1 ns..80.0 ns, quant-main 72.7 ns..83.2 ns, reflex 2.35 µs..5.42 µs, alien 3.35 µs..4.18 µs
- topo.sum-dashboard: quant 5.12 µs..5.80 µs, quant-main 5.12 µs..5.76 µs, reflex 5.86 µs..6.01 µs, alien 13.81 µs..14.21 µs
- topo.sheet-edit: quant 254.19 µs..287.59 µs, quant-main 261.96 µs..283.82 µs, reflex 253.95 µs..288.58 µs, alien 287.94 µs..308.18 µs
- topo.sheet-absorbed: quant 92.10 µs..94.99 µs, quant-main 91.24 µs..99.54 µs, reflex 85.76 µs..90.04 µs, alien 90.82 µs..94.33 µs
- topo.store-selectors: quant 39.34 µs..43.93 µs, quant-main 39.71 µs..44.24 µs, reflex 38.08 µs..40.56 µs, alien 42.20 µs..45.22 µs
- topo.fine-store: quant 527.7 ns..569.1 ns, quant-main 530.6 ns..557.2 ns, reflex 649.8 ns..670.8 ns, alien 725.2 ns..774.0 ns
- topo.select-naive: quant 51.29 µs..55.51 µs, quant-main 50.61 µs..83.89 µs, reflex 45.46 µs..50.75 µs, alien 43.21 µs..48.46 µs
- topo.select-keyed: quant 90.3 ns..115.9 ns, quant-main 90.0 ns..106.9 ns, reflex 186.7 ns..202.1 ns, alien 124.6 ns..128.8 ns
- topo.keyed-projection-hub: quant 10.16 µs..10.38 µs, quant-main 9.88 µs..10.42 µs, reflex 9.98 µs..10.29 µs, alien 9.70 µs..10.27 µs
- topo.viewport-resize: quant 14.57 µs..16.64 µs, quant-main 15.04 µs..16.51 µs, reflex 13.88 µs..14.87 µs, alien 14.05 µs..15.81 µs
- topo.clock-frame: quant 14.20 µs..15.25 µs, quant-main 14.05 µs..15.38 µs, reflex 14.05 µs..16.25 µs, alien 14.55 µs..16.12 µs
- topo.theme-toggle: quant 44.35 µs..47.41 µs, quant-main 44.20 µs..47.58 µs, reflex 43.22 µs..46.86 µs, alien 43.60 µs..47.33 µs
- topo.list-pipeline: quant 30.74 µs..33.10 µs, quant-main 30.67 µs..31.78 µs, reflex 31.02 µs..32.27 µs, alien 31.33 µs..32.62 µs
- topo.profile-chain: quant 359.3 ns..386.7 ns, quant-main 357.9 ns..397.4 ns, reflex 459.7 ns..498.2 ns, alien 397.2 ns..450.8 ns
