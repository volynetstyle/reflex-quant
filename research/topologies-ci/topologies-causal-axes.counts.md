Per measured step (mean of 256 steps after 64 warm-up steps).

| scenario | reads | cursor hits | defers | tails | lookups | index + mark walks | walked | moves | new rel. | removed | executions | marks | validation loads | alien new links | alien removed |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| topo.kd.cutoff-k1 | 1.00 | 1.00 | 0 | 0 | 0 | 0 + 0 | 0 | 0 | 0 | 0 | 1.00 | 3.00 | 5.00 | 0 | 0 |
| topo.kd.cutoff-k2 | 2.00 | 2.00 | 0 | 0 | 0 | 0 + 0 | 0 | 0 | 0 | 0 | 2.00 | 5.00 | 4097 | 0 | 0 |
| topo.kd.cutoff-k16 | 16 | 16 | 0 | 0 | 0 | 0 + 0 | 0 | 0 | 0 | 0 | 16 | 33 | 4097 | 0 | 0 |
| topo.kd.cutoff-k256 | 256 | 256 | 0 | 0 | 0 | 0 + 0 | 0 | 0 | 0 | 0 | 256 | 513 | 4097 | 0 | 0 |
| topo.kd.cutoff-k4096 | 4096 | 4096 | 0 | 0 | 0 | 0 + 0 | 0 | 0 | 0 | 0 | 4096 | 8193 | 4097 | 0 | 0 |
| topo.kd.one-changes-k1 | 4098 | 4098 | 0 | 0 | 0 | 0 + 0 | 0 | 0 | 0 | 0 | 3.00 | 3.00 | 3.00 | 0 | 0 |
| topo.kd.one-changes-k2 | 4099 | 4099 | 0 | 0 | 0 | 0 + 0 | 0 | 0 | 0 | 0 | 4.00 | 5.00 | 1026 | 0 | 0 |
| topo.diamonds-256 | 1.00 | 1.00 | 0 | 0 | 0 | 0 + 0 | 0 | 0 | 0 | 0 | 1.00 | 1026 | 1025 | 0 | 0 |
| topo.join-w2 | 2.00 | 2.00 | 0 | 0 | 0 | 0 + 0 | 0 | 0 | 0 | 0 | 2.00 | 5.00 | 4099 | 0 | 0 |
| topo.join-w64 | 64 | 64 | 0 | 0 | 0 | 0 + 0 | 0 | 0 | 0 | 0 | 64 | 129 | 4161 | 0 | 0 |
| topo.funnel-w64 | 64 | 64 | 0 | 0 | 0 | 0 + 0 | 0 | 0 | 0 | 0 | 64 | 130 | 67 | 0 | 0 |
