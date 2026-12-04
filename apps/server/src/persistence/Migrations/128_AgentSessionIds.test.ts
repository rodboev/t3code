// @effect-diagnostics nodeBuiltinImport:off -- Writes a real Pi session file for the migration to read.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";

const layer = it.layer(NodeSqliteClient.layer({ filename: ":memory:" }));

layer("128_AgentSessionIds", (it) => {
  it.effect("hides IDs no agent session stands behind and keeps the rest", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 127 });
      const sessionDir = yield* Effect.acquireRelease(
        Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "pi-sessions-"))),
        (dir) => Effect.sync(() => NodeFS.rmSync(dir, { recursive: true, force: true })),
      );
      const piSessionFile = NodePath.join(sessionDir, "0001_stored.jsonl");
      const piSessionId = "00000000-0000-4000-8000-000000000003";
      NodeFS.writeFileSync(
        piSessionFile,
        `${JSON.stringify({ type: "session", version: 3, id: piSessionId, cwd: "/workspace" })}\n`,
      );

      const allocated = (uuid: string) =>
        `provider-thread:provider:claudeAgent:native-thread:${uuid}`;
      const threads = {
        unopenedClaude: { id: allocated("c1"), driver: "claudeAgent", nativeId: "c1" },
        answeredClaude: { id: allocated("c2"), driver: "claudeAgent", nativeId: "c2" },
        importedClaude: {
          id: "provider-thread:provider:claudeAgent:provider-instance:claude:native-thread:c3",
          driver: "claudeAgent",
          nativeId: "c3",
        },
        forkedClaude: {
          id: allocated("c4"),
          driver: "claudeAgent",
          nativeId: "c4",
          forkedFrom: { providerThreadId: allocated("c2") },
        },
        pi: { id: "provider-thread:pi", driver: "pi", nativeId: piSessionFile },
        piMissingFile: {
          id: "provider-thread:pi-missing",
          driver: "pi",
          nativeId: "/sessions/missing.jsonl",
        },
        codex: { id: "provider-thread:codex", driver: "codex", nativeId: "019a" },
      };
      for (const thread of Object.values(threads)) {
        const payload = {
          id: thread.id,
          driver: thread.driver,
          nativeThreadRef: { driver: thread.driver, nativeId: thread.nativeId, strength: "strong" },
          forkedFrom: "forkedFrom" in thread ? thread.forkedFrom : null,
        };
        yield* sql`
          INSERT INTO orchestration_v2_projection_provider_threads (
            provider_thread_id, thread_id, owner_node_id, provider, provider_session_id, status,
            first_run_ordinal, last_run_ordinal, updated_at, payload_json
          ) VALUES (
            ${thread.id}, 'thread', NULL, 'instance', NULL, 'idle',
            NULL, NULL, '2026-11-01T00:00:00.000Z', ${JSON.stringify(payload)}
          )
        `;
      }
      const turn = (id: string, providerThreadId: string, nativeId: string) => sql`
        INSERT INTO orchestration_v2_projection_provider_turns (
          provider_turn_id, thread_id, provider_thread_id, node_id, ordinal, status, payload_json
        ) VALUES (
          ${id}, 'thread', ${providerThreadId}, 'node', 1, 'completed',
          ${JSON.stringify({ nativeTurnRef: { driver: "claudeAgent", nativeId, strength: "weak" } })}
        )
      `;
      // A start that never reached Claude keeps T3's synthetic turn ID.
      yield* turn("turn-1", threads.unopenedClaude.id, "turn:attempt-1");
      yield* turn("turn-2", threads.answeredClaude.id, "6f0c-assistant-message");

      yield* runMigrations({ toMigrationInclusive: 128 });

      const rows = yield* sql<{ provider_thread_id: string; payload_json: string }>`
        SELECT provider_thread_id, payload_json FROM orchestration_v2_projection_provider_threads
      `;
      const fields = Object.fromEntries(
        rows.map((row) => {
          const payload = JSON.parse(row.payload_json);
          return [
            row.provider_thread_id,
            { started: payload.nativeThreadStarted, sessionId: payload.nativeSessionId },
          ];
        }),
      );
      assert.deepStrictEqual(
        Object.fromEntries(
          Object.entries(threads).map(([name, thread]) => [name, fields[thread.id]]),
        ),
        {
          unopenedClaude: { started: false, sessionId: undefined },
          answeredClaude: { started: undefined, sessionId: undefined },
          importedClaude: { started: undefined, sessionId: undefined },
          forkedClaude: { started: undefined, sessionId: undefined },
          pi: { started: undefined, sessionId: piSessionId },
          piMissingFile: { started: undefined, sessionId: null },
          codex: { started: undefined, sessionId: undefined },
        },
      );
    }).pipe(Effect.scoped),
  );
});
