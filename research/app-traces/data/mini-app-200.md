## Census (all live nodes seen, every run)

- producer: 80; in-degree 0:80; out-degree 1:4 2:5 3:1 4:18 5:1 6:1 7:50
- computed: 427; in-degree 1:418 2:7 3:1 4:1; out-degree 0:302 1:115 2:5 4:1 6:1 7:1 201:2
- watcher: 134; in-degree 1:82 2:52; out-degree 0:134
- height: 0:80 1:27 2:7 3:8 4:411 5:108

## mini-app, 200 rows

| interaction | n | writes | marks | woken watchers (d) | stale computeds: dirty / demanded / undemanded | k of demanded | joins (k≥2): d | loads base → cert |
| --- | ---: | ---: | ---: | --- | --- | --- | --- | ---: |
| select row | 6 | 29.3 | 739.0 | 361.0 (0:15 1:1135 2:1010 4:6) | 3.8 / 353.8 / 0.0 | 1:2113 2:10 | 2:10 | 354.7 → 354.7 |
| filter | 3 | 91.3 | 55.0 | 21.0 (1:54 2:6 4:3) | 4.0 / 15.0 / 0.0 | 1:45 |  | 16.0 → 16.0 |
| search keystroke | 6 | 75.0 | 59.0 | 26.0 (1:132 2:18 4:6) | 5.0 / 15.0 / 0.0 | 1:90 |  | 16.0 → 16.0 |
| editor keystroke | 5 | 40.0 | 31.0 | 11.0 (1:50 4:5) | 3.0 / 8.0 / 0.0 | 1:40 |  | 8.0 → 8.0 |
| cycle status | 4 | 44.0 | 889.0 | 434.0 (0:8 1:916 2:808 4:4) | 8.0 / 423.0 / 0.0 | 1:1680 2:8 4:4 | 2:8 4:4 | 424.0 → 424.0 |
| batch scenario | 1 | 95.0 | 897.0 | 438.0 (0:300 1:84 2:53 4:1) | 9.0 / 18.0 / 0.0 | 1:17 4:1 | 4:1 | 19.0 → 19.0 |
| heartbeat ping | 3 | 40.0 | 33.0 | 11.0 (1:30 4:3) | 3.0 / 8.0 / 0.0 | 1:24 |  | 8.0 → 8.0 |
| insight refetch | 1 | 43.0 | 43.0 | 18.0 (1:16 2:1 4:1) | 3.0 / 8.0 / 0.0 | 1:8 |  | 8.0 → 8.0 |
| background | 1 | 1.0 | 7.0 | 7.0 (1:6 4:1) | 0.0 / 0.0 / 0.0 |  |  | 0.0 → 0.0 |
| save title | 1 | 70.0 | 311.0 | 33.0 (0:3 1:25 2:4 4:1) | 10.0 / 125.0 / 0.0 | 1:124 4:1 | 4:1 | 125.0 → 125.0 |

Demanded STALE computeds: 4165; k=1 99%; k=1 with the cause cut off 0%; certificate saves loads at 0% (0 loads of 4184).
(d, k) of demanded: (1,1):4108 (2,1):19 (2,2):18 (4,1):14 (4,4):6

