import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { readPiSessionId } from "@t3tools/provider-pi/server/sessionFile";

// Pi's native thread ID is its session file path; its session UUID is in that file's header.
const backfillPiSessionIds = Effect.fn("128_AgentSessionIds.backfillPiSessionIds")(function* (
  sql: SqlClient.SqlClient,
) {
  const rows = yield* sql<{ provider_thread_id: string; session_file: string }>`
    SELECT provider_thread_id, json_extract(payload_json, '$.nativeThreadRef.nativeId') AS session_file
    FROM orchestration_v2_projection_provider_threads
    WHERE json_valid(payload_json)
      AND json_extract(payload_json, '$.driver') = 'pi'
      AND json_type(payload_json, '$.nativeSessionId') IS NULL
  `;
  for (const row of rows) {
    yield* sql`
      UPDATE orchestration_v2_projection_provider_threads
      SET payload_json = json_set(payload_json, '$.nativeSessionId', ${readPiSessionId(row.session_file)})
      WHERE provider_thread_id = ${row.provider_thread_id}
    `;
  }
});

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* backfillPiSessionIds(sql);
  // A Claude session ID the adapter allocated shows only once Claude answers in it. Imports derive
  // an instance-scoped ID and forks copy an existing session, so neither matches here.
  yield* sql`
    UPDATE orchestration_v2_projection_provider_threads AS provider_thread
    SET payload_json = json_set(payload_json, '$.nativeThreadStarted', json('false'))
    WHERE json_valid(provider_thread.payload_json)
      AND json_extract(provider_thread.payload_json, '$.driver') = 'claudeAgent'
      AND json_type(provider_thread.payload_json, '$.nativeThreadStarted') IS NULL
      AND json_type(provider_thread.payload_json, '$.forkedFrom') = 'null'
      AND provider_thread.provider_thread_id =
        'provider-thread:provider:claudeAgent:native-thread:' ||
        json_extract(provider_thread.payload_json, '$.nativeThreadRef.nativeId')
      AND NOT EXISTS (
        SELECT 1
        FROM orchestration_v2_projection_provider_turns provider_turn
        WHERE provider_turn.provider_thread_id = provider_thread.provider_thread_id
          AND json_valid(provider_turn.payload_json)
          AND json_extract(provider_turn.payload_json, '$.nativeTurnRef.nativeId') NOT LIKE 'turn:%'
      )
  `;
});
