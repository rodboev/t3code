// @effect-diagnostics nodeBuiltinImport:off -- Migrations run without a FileSystem service, and the header is one bounded read.
import * as NodeFS from "node:fs";

import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export const PiSessionHeader = Schema.Struct({
  type: Schema.Literal("session"),
  id: Schema.NonEmptyString,
});
const decodeHeader = Schema.decodeUnknownOption(PiSessionHeader);

/** The session UUID in a Pi session file's header line, or null when the file has none. */
export function readPiSessionId(sessionFile: string): string | null {
  try {
    const fd = NodeFS.openSync(sessionFile, "r");
    try {
      const buffer = Buffer.alloc(65536);
      const text = buffer.toString("utf8", 0, NodeFS.readSync(fd, buffer, 0, buffer.length, 0));
      const header = decodeHeader(JSON.parse(text.split("\n", 1)[0] ?? ""));
      return Option.isSome(header) ? header.value.id : null;
    } finally {
      NodeFS.closeSync(fd);
    }
  } catch {
    return null;
  }
}
