import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { ignoreClosedPipe } from "./quiet-pipe";

const failure = (code: string): Error => Object.assign(new Error(`write ${code}`), { code });

describe("ignoreClosedPipe", () => {
  it("lets a reader close the pipe, and no other failure pass", () => {
    const stream = new EventEmitter();
    ignoreClosedPipe(stream);
    expect(() => stream.emit("error", failure("EPIPE"))).not.toThrow();
    expect(() => stream.emit("error", failure("ENOSPC"))).toThrow("write ENOSPC");
  });

  it("covers both outputs of every command", async () => {
    const outputs = [process.stdout, process.stderr];
    const before = outputs.map((output) => output.listeners("error"));
    const argv = process.argv;
    const write = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    process.argv = ["node", "podo", "--help"];
    try {
      await import("./index");
    } finally {
      process.argv = argv;
      write.mockRestore();
    }
    const added = outputs.map((output, index) => output.listeners("error").filter((each) => !before[index]?.includes(each)));
    expect(added.map((listeners) => listeners.length)).toEqual([1, 1]);
    added.forEach(([listener], index) => {
      expect(() => listener?.(failure("EPIPE"))).not.toThrow();
      outputs[index]?.removeListener("error", listener as () => void);
    });
  });
});
