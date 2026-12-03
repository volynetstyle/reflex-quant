// Surface paths the public suites do not reach: update (closure, untracked)
// and a watcher's cleanup (untracked from the host).
export const custom = [
  {
    id: "upd.plain",
    note: "16 updates of a signal nobody reads",
    setup(api) {
      const s = api.signal(0);
      const inc = (v) => v + 1;
      return () => {
        for (let k = 0; k < 16; k++) api.update(s, inc);
        return api.peek(s) & 1023;
      };
    },
  },
  {
    id: "upd.effect",
    note: "one update that reruns one effect",
    setup(api) {
      const s = api.signal(0);
      const inc = (v) => v + 1;
      let runs = 0;
      api.effect(() => {
        api.readSignal(s);
        runs++;
      });
      return () => {
        api.update(s, inc);
        return runs & 1023;
      };
    },
  },
  {
    id: "cleanup.rerun",
    note: "one write that reruns an effect with a cleanup",
    setup(api) {
      const s = api.signal(0);
      let cleaned = 0;
      const cleanup = () => {
        cleaned++;
      };
      api.effect(() => {
        api.readSignal(s);
        return cleanup;
      });
      return (i) => {
        api.set(s, i);
        return cleaned & 1023;
      };
    },
  },
];
