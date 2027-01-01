import { beforeEach, expect, it, vi } from "vitest";
import type { WorkerResponse } from "./protocol";
import { PyodideClient } from "./pyodideClient";

const workers = vi.hoisted(
  () =>
    [] as Array<{
      terminate: () => void;
      onmessage: (event: { data: WorkerResponse }) => void;
      onerror: (event: { message: string }) => void;
    }>,
);

vi.mock("./pyodide.worker?worker", () => ({
  default: class {
    terminate = vi.fn();
    postMessage = vi.fn();
    onmessage = vi.fn();
    onerror = vi.fn();
    constructor() {
      workers.push(this);
    }
  },
}));

beforeEach(() => {
  workers.length = 0;
});

const result = { gcode: "G1 X1", stdout: "ok" };

it("recreates the interpreter after initialization fails", async () => {
  const client = new PyodideClient();
  const failed = client.run("a", vi.fn());
  workers[0].onmessage({ data: { type: "init-error", error: "offline" } });
  await expect(failed).rejects.toThrow("offline");
  expect(workers[0].terminate).toHaveBeenCalledOnce();
  const started = vi.fn();
  const retry = client.run("b", started);
  workers[1].onmessage({ data: { type: "running" } });
  expect(started).toHaveBeenCalledOnce();
  workers[1].onmessage({ data: { type: "run-result", result } });
  await expect(retry).resolves.toEqual(result);
});

it("rejects pending work on crash and ignores late responses after stop", async () => {
  const client = new PyodideClient();
  const pending = client.run("a", vi.fn());
  client.stop();
  await expect(pending).rejects.toThrow("stopped");
  const retry = client.run("b", vi.fn());
  workers[0].onmessage({ data: { type: "run-result", result } });
  workers[1].onerror({ message: "crash" });
  await expect(retry).rejects.toThrow("crash");
  expect(workers[1].terminate).toHaveBeenCalledOnce();
});

it("serializes scripts and reuses the interpreter after Python exceptions", async () => {
  const client = new PyodideClient();
  const failed = client.run("a", vi.fn());
  await expect(client.run("b", vi.fn())).rejects.toThrow("already running");
  workers[0].onmessage({ data: { type: "run-error", error: "ValueError" } });
  await expect(failed).rejects.toThrow("ValueError");
  const retry = client.run("b", vi.fn());
  workers[0].onmessage({ data: { type: "run-result", result } });
  await expect(retry).resolves.toEqual(result);
  expect(workers).toHaveLength(1);
});
