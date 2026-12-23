import { type Task, collectBuffers, runTask } from "./ProceduralGenerator";

interface WorkerScope {
  onmessage: ((e: MessageEvent<{ id: number; task: Task }>) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
}

const scope = self as unknown as WorkerScope;

scope.onmessage = (e) => {
  const { id, task } = e.data;
  try {
    const result = runTask(task);
    scope.postMessage({ id, result }, [...collectBuffers(result)]);
  } catch (error) {
    scope.postMessage({ id, error: error instanceof Error ? `${error.message}\n${error.stack}` : String(error) });
  }
};
