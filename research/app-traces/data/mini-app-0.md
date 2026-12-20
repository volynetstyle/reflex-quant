## Census (all live nodes seen, every run)

- producer: 30; in-degree 0:30; out-degree 1:3 2:5 3:1 4:18 5:1 6:1 7:1
- computed: 35; in-degree 1:26 2:7 3:1 4:1; out-degree 0:8 1:17 2:5 4:1 5:2 6:1 7:1
- watcher: 36; in-degree 1:33 2:3; out-degree 0:36
- height: 0:30 1:27 2:7 3:8 4:19 5:10

## mini-app, 4 rows

| interaction | n | writes | marks | woken watchers (d) | stale computeds: dirty / demanded / undemanded | k of demanded | joins (k≥2): d | loads base → cert |
| --- | ---: | ---: | ---: | --- | --- | --- | --- | ---: |
| select row | 4 | 23.0 | 81.5 | 32.0 (0:9 1:97 2:18 4:4) | 3.8 / 25.3 / 0.0 | 1:95 2:6 | 2:6 | 26.0 → 26.0 |
| filter | 3 | 39.7 | 55.0 | 21.0 (1:54 2:6 4:3) | 4.0 / 15.0 / 0.0 | 1:45 |  | 16.0 → 16.0 |
| search keystroke | 6 | 42.3 | 59.0 | 26.0 (1:132 2:18 4:6) | 5.0 / 15.0 / 0.0 | 1:90 |  | 16.0 → 16.0 |
| editor keystroke | 5 | 40.0 | 31.0 | 11.0 (1:50 4:5) | 3.0 / 8.0 / 0.0 | 1:40 |  | 8.0 → 8.0 |
| cycle status | 4 | 44.0 | 105.0 | 42.0 (0:8 1:132 2:24 4:4) | 8.0 / 31.0 / 0.0 | 1:112 2:8 4:4 | 2:8 4:4 | 32.0 → 32.0 |
| batch scenario | 1 | 46.0 | 113.0 | 46.0 (0:6 1:35 2:4 4:1) | 9.0 / 18.0 / 0.0 | 1:17 4:1 | 4:1 | 19.0 → 19.0 |
| heartbeat ping | 3 | 40.0 | 33.0 | 11.0 (1:30 4:3) | 3.0 / 8.0 / 0.0 | 1:24 |  | 8.0 → 8.0 |
| insight refetch | 1 | 43.0 | 43.0 | 18.0 (1:16 2:1 4:1) | 3.0 / 8.0 / 0.0 | 1:8 |  | 8.0 → 8.0 |
| background | 2 | 1.0 | 5.0 | 4.5 (1:7 4:2) | 0.0 / 0.0 / 0.0 |  |  | 0.0 → 0.0 |
| save title | 1 | 69.0 | 112.0 | 32.0 (0:3 1:24 2:4 4:1) | 10.0 / 27.0 / 0.0 | 1:26 4:1 | 4:1 | 27.0 → 27.0 |

Demanded STALE computeds: 477; k=1 96%; k=1 with the cause cut off 2%; certificate saves loads at 0% (0 loads of 494).
(d, k) of demanded: (1,1):430 (2,1):15 (2,2):14 (4,1):12 (4,4):6

