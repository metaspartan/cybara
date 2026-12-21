import type { Task } from "../types";

export function getTaskAction(task: Pick<Task, "config">): string {
  return task.config?.action ?? "";
}
