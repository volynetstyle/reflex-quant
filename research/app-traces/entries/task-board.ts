// task-board as its scenario wires it: one render effect over `summary`.
// Optionally more tasks (data scale only).
import { effect } from "TASKBOARD/reactivity";
import { boardActions, summary, tasks, isTaskSelected } from "TASKBOARD/task-board";

export function mount(n: number) {
  for (let i = tasks.size; i < n; i++)
    tasks.set(`G-${i}`, { id: `G-${i}`, title: `Generated ${i}`, assignee: i % 2 ? "Ada" : "Lin", status: i % 3 ? "backlog" : "done" });
  boardActions.flush();
  const renders: string[] = [];
  const stop = effect(() => {
    renders.push(summary.filterLabel + "|" + summary.visible + "|" + summary.completed + "|" + summary.activeTitle);
  });
  return { actions: boardActions, ids: [...tasks.keys()], stop, renders, isTaskSelected };
}
