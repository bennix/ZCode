# Two-image batches with truncation recovery

When a request contains more than two visible image blocks, core runtime analyzes them in source order, normally two per batch. At two or fewer images the request is unchanged. Each batch carries the current task and nearby text. Runtime projects factual summaries into the outgoing request without changing persisted messages or source files. CUA references to replaced rasters are invalidated.

Core runtime owns dispatch and result projection. Existing session batch memory owns
successful summaries and routing checkpoints. A pair that reaches the output limit
saves a split checkpoint before starting singles. Resume reads it and skips the
failed pair. Each single starts with an 8,000-token total budget and can retry once
at 16,000, both clamped to the model maximum. If clamping makes the second budget
identical, skip the retry. Continue to account for usage of truncated responses.
On a second limit, store an exhausted checkpoint so plain continuation with the
same inputs does not send either request again. A changed task, image, or model
starts a new attempt. Cancellation and API errors do not trigger budget
escalation or an exhausted checkpoint. Incomplete text is
never forwarded to synthesis or stored as an analysis result.

```text
pair → complete → persist summary
     → output limit → persist split → single 1 → single 2 → combine
                                       each: restore or run → limit → one larger retry
                                       API error or cancellation → stop
```

The fingerprint, rather than batch number, determines replay identity. No second queue or state owner is introduced. Desktop continuous and mobile replayable delivery both use existing model events; this change does not alter Host ownership or stream delivery.

Acceptance: 2 images unchanged; 3 split 2/1; 8 split 2/2/2/2; a truncated pair retries as 1/1; the failed pair is not resent after interruption; successful singles are reused; single-image truncation and cancellation stop the turn; source stays intact.
