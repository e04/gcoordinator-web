import PyodideWorker from "./pyodide.worker?worker";
import type { RunResult, WorkerMessage, WorkerResponse } from "./protocol";

// A Python interpreter handles one script at a time. The runner queues edits.
export class PyodideClient {
  private worker?: Worker;
  private pending?: {
    started: () => void;
    resolve: (result: RunResult) => void;
    reject: (error: Error) => void;
  };

  stop(error = new Error("Execution stopped")) {
    this.worker?.terminate();
    this.worker = undefined;
    this.pending?.reject(error);
    this.pending = undefined;
  }

  private createWorker() {
    const worker = new PyodideWorker();
    worker.onerror = (event) => {
      if (worker === this.worker)
        this.stop(new Error(event.message || "Worker failed"));
    };
    worker.onmessageerror = () => {
      if (worker === this.worker)
        this.stop(new Error("Invalid worker response"));
    };
    worker.onmessage = ({ data }: MessageEvent<WorkerResponse>) => {
      if (worker !== this.worker || !this.pending) return;
      switch (data.type) {
        case "running":
          return this.pending.started();
        case "init-error":
          return this.stop(new Error(data.error));
        case "run-error":
          this.pending.reject(new Error(data.error));
          break;
        case "run-result":
          this.pending.resolve(data.result);
          break;
      }
      this.pending = undefined;
    };
    return worker;
  }

  async run(code: string, started: () => void): Promise<RunResult> {
    if (this.pending) throw new Error("Python is already running");
    const worker = (this.worker ??= this.createWorker());
    return new Promise((resolve, reject) => {
      this.pending = { resolve, reject, started };
      try {
        worker.postMessage({ type: "run", code } satisfies WorkerMessage);
      } catch (error) {
        this.stop(new Error(String(error)));
      }
    });
  }
}
