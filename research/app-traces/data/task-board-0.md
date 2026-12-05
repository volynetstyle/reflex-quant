## Census (all live nodes seen, every run)

- producer: 4; in-degree 0:4; out-degree 1:4
- computed: 5; in-degree 1:4 5:1; out-degree 0:4 4:1
- watcher: 0; in-degree ; out-degree 
- height: 0:4 1:1 2:4

## task-board, 3 rows

| interaction | n | writes | marks | woken watchers (d) | stale computeds: dirty / demanded / undemanded | k of demanded | joins (k≥2): d | loads base → cert |
| --- | ---: | ---: | ---: | --- | --- | --- | --- | ---: |
| select | 3 | 0.7 | 6.0 | 0.7 (4:2) | 0.7 / 2.7 / 0.0 | 1:8 |  | 2.7 → 2.7 |
| search keystroke | 4 | 1.0 | 9.0 | 1.0 (4:4) | 1.0 / 4.0 / 0.0 | 1:16 |  | 4.0 → 4.0 |
| filter | 3 | 1.0 | 9.0 | 1.0 (4:3) | 1.0 / 4.0 / 0.0 | 1:12 |  | 4.0 → 4.0 |
| move | 3 | 1.3 | 6.0 | 0.7 (4:2) | 0.7 / 2.7 / 0.0 | 1:8 |  | 2.7 → 2.7 |

Demanded STALE computeds: 44; k=1 100%; k=1 with the cause cut off 0%; certificate saves loads at 0% (0 loads of 44).
(d, k) of demanded: (1,1):44

