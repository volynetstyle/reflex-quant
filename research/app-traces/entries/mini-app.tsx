/** @jsxImportSource @volynets/reflex-dom */
// mini-app as main.tsx mounts it, with the task list optionally lengthened
// (same code, more rows: data scale, not topology).
import { createRuntime } from "@volynets/reflex";
import { render } from "@volynets/reflex-dom";
import { DemoApp } from "MINI/app";
import { createDemoApp } from "MINI/state/demo.app";
import { demoTasks } from "MINI/state/demo.data";

export function mount(n: number) {
  const base = [...demoTasks];
  for (let i = base.length; i < n; i++) {
    const t = base[i % base.length]!;
    (demoTasks as unknown as unknown[]).push({ ...t, id: `GEN-${i}`, title: `${t.title} ${i}`, points: (i % 8) + 1 });
  }
  const runtime = createRuntime({ effectStrategy: "flush" });
  const model = createDemoApp();
  const root = document.getElementById("app")!;
  render(<DemoApp model={model} runtimeScope={runtime.ctx.scope} />, root);
  return { model, ids: demoTasks.map((t) => t.id), root };
}
