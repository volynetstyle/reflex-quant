## Census (all live nodes seen, every run)

- producer: 4; in-degree 0:4; out-degree 1:4
- computed: 5; in-degree 1:4 5:1; out-degree 0:4 4:1
- watcher: 0; in-degree ; out-degree 
- height: 0:4 1:1 2:4

## task-board, 200 rows

| interaction | n | writes | marks | woken watchers (d) | stale computeds: dirty / demanded / undemanded | k of demanded | joins (k≥2): d | loads base → cert |
| --- | ---: | ---: | ---: | --- | --- | --- | --- | ---: |
| select | 6 | 0.8 | 7.5 | 0.8 (4:5) | 0.8 / 3.3 / 0.0 | 1:20 |  | 3.3 → 3.3 |
| search keystroke | 4 | 1.0 | 9.0 | 1.0 (4:4) | 1.0 / 4.0 / 0.0 | 1:16 |  | 4.0 → 4.0 |
| filter | 3 | 1.0 | 9.0 | 1.0 (4:3) | 1.0 / 4.0 / 0.0 | 1:12 |  | 4.0 → 4.0 |
| move | 4 | 1.0 | 4.5 | 0.5 (4:2) | 0.5 / 2.0 / 0.0 | 1:8 |  | 2.0 → 2.0 |

Demanded STALE computeds: 56; k=1 100%; k=1 with the cause cut off 0%; certificate saves loads at 0% (0 loads of 56).
(d, k) of demanded: (1,1):56

