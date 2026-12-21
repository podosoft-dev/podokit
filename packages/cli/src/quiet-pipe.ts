import type { EventEmitter } from "node:events";

/**
 * Lets a reader such as `head` close the pipe: the writes after that fail with
 * EPIPE, which without a listener ends the process with a stack trace. The
 * command goes on, so one that changes files is not cut off half way.
 */
export function ignoreClosedPipe(...streams: EventEmitter[]): void {
  for (const stream of streams) {
    stream.on("error", (error: NodeJS.ErrnoException) => {
      if (error.code !== "EPIPE") throw error;
    });
  }
}
