import { hashContent } from "@podosoft/podokit-template-engine";

/**
 * How the CLI reads, compares, and writes the files of a project. Git checks text
 * out with CRLF on Windows, so line endings are no edit of the owner: comparing
 * ignores them, and a file that is written again keeps the ones it has. Bytes that
 * are not UTF-8 text are only ever compared or replaced as a whole.
 */

/** The text of a file, or null when its bytes are not UTF-8 text. */
export function utf8Text(content: string | Buffer): string | null {
  if (typeof content === "string") return content;
  const text = content.toString("utf8");
  return !content.includes(0) && Buffer.from(text, "utf8").equals(content) ? text : null;
}

/** Text with a line feed at the end of every line, as the templates have it. */
export function withLineFeeds(text: string): string {
  return text.replaceAll("\r\n", "\n");
}

/** The hash that the lock records: the same for a file with other line endings. */
export function hashFile(content: string | Buffer): string {
  if (!content.includes("\r\n")) return hashContent(content);
  const text = utf8Text(content);
  return hashContent(text === null ? content : withLineFeeds(text));
}

/** `content` with the line endings that most lines of `previous` have; `previous` itself when nothing else differs. */
export function keepLineEndings(content: string | Buffer, previous: Buffer): string | Buffer {
  const before = utf8Text(previous);
  const text = utf8Text(content);
  if (before === null || text === null) return content;
  const next = withLineFeeds(text);
  if (next === withLineFeeds(before)) return previous;
  const lines = before.split("\n").length - 1;
  if (!lines) return content;
  const returns = before.split("\r\n").length - 1;
  return returns * 2 > lines ? next.replaceAll("\n", "\r\n") : next;
}

/** The text to change a part of, with line feeds. Refuses a file that would lose bytes. */
export function editableText(path: string, content: string | Buffer): string {
  const text = utf8Text(content);
  if (text === null) {
    throw new Error(
      `${path} holds bytes that are not UTF-8 text, so PodoKit does not change a part of it. ` +
        "Save the file as UTF-8, then run the command again.",
    );
  }
  return withLineFeeds(text);
}
