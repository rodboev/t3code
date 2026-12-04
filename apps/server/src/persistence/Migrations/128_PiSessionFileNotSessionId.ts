import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Pi's native thread ID is its session file path, which earlier builds said its tools open by.
  yield* sql`
    UPDATE orchestration_v2_projection_provider_sessions
    SET payload_json = json_set(payload_json, '$.capabilities.threads.exposesNativeThreadId', json('false'))
    WHERE driver = 'pi'
      AND json_valid(payload_json)
      AND json_extract(payload_json, '$.capabilities.threads.exposesNativeThreadId') = 1
  `;
});
