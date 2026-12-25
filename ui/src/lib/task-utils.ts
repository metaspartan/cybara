import type { Task } from "../types";

export function getTaskPrompt(task: Pick<Task, "config">): string {
  const action = task.config?.action;
  return typeof action === "string" ? action : "";
}
