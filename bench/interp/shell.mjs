// One measurement in any JavaScript shell or Node: the protocol of
// bench/engines/shell.mjs (research/engines-env), written without syntax newer
// than ES2017 so that Hermes and XS run it unchanged.
//
// A checksum of steps 1..64, then a warm-up of at least 300 ms and 2,065
// steps, a batch calibrated to ~10 ms (100 ms when the only clock is
// Date.now), a full GC where the shell offers one, and 21 timed batches;
// ns/step is their median.

var g = globalThis;

function clock() {
  if (g.performance && typeof g.performance.now === "function") return ["performance.now", function () { return g.performance.now(); }];
  if (typeof g.preciseTime === "function") return ["preciseTime", function () { return g.preciseTime() * 1000; }];
  if (typeof g.dateNow === "function") return ["dateNow", function () { return g.dateNow(); }];
  return ["Date.now", function () { return Date.now(); }];
}

var print = typeof g.print === "function" && typeof g.process === "undefined"
  ? g.print
  : function (s) { console.log(s); };

function fold(acc, value) {
  return (Math.imul(acc, 31) + (Number(value) | 0)) | 0;
}

export function measure(api, suite, scenario, verify) {
  var step = scenario.setup(api);
  var checksum = 7;
  for (var i = 1; i <= 64; i++) {
    var value = step(i);
    if (!Number.isFinite(Number(value))) throw new Error(scenario.id + ": non-finite result at step " + i + ": " + value);
    checksum = fold(checksum, value);
  }
  if (verify) {
    print(JSON.stringify({ suite: suite, id: scenario.id, checksum: checksum }));
    return;
  }

  var c = clock();
  var clockName = c[0];
  var now = c[1];
  var target = clockName === "Date.now" || clockName === "dateNow" ? 100 : 10;
  var sink = 0;
  var n = 65;
  var start = now();
  while (now() - start < 300 || n < 2065) sink = fold(sink, step(n++));
  var batch = 1;
  for (;;) {
    var t0 = now();
    for (var k = 0; k < batch; k++) sink = fold(sink, step(n++));
    if (now() - t0 > target || batch > 16777216) break;
    batch *= 2;
  }
  var collected = typeof g.gc === "function";
  if (collected) g.gc();
  var samples = [];
  for (var s = 0; s < 21; s++) {
    var t = now();
    for (var j = 0; j < batch; j++) sink = fold(sink, step(n++));
    samples.push(((now() - t) * 1e6) / batch);
  }
  samples.sort(function (a, b) { return a - b; });
  print(JSON.stringify({
    suite: suite, id: scenario.id, checksum: checksum,
    nsPerStep: samples[10], q1: samples[5], q3: samples[15], batch: batch,
    clock: clockName, targetMs: target, gc: collected, sink: sink & 1,
  }));
}
