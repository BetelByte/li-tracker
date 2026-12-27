# Local generation bridge probe

Run `sh tests/probes/run-bridge.sh` explicitly. It needs Bun and the existing `~/Lumiverse` checkout, its local `v1.3.0` tag and its installed `node_modules`. It is not part of `bun test`.

The launcher exports only tagged Lumiverse `src` to a private temporary directory and copies this worktree's Li-Tracker `src` there. Both Bun processes use `--no-install --no-env-file`, a clean environment and scratch paths. The host fetch wrapper allows only the one loopback completions URL and refuses redirects. No app startup, credentials, saved chats or external service are needed. The generation profile is in temporary in-memory SQLite. The probe supplies two fake turns, a memory journal, permissions and a fixed token count. It stubs the unrelated image library `sharp`.

Each scan runs the actual Li-Tracker backend inside a fresh v1.3.0 Spindle worker process. The real WorkerHost dispatches generation to the real raw/quiet services and custom OpenAI-compatible provider. Both routes use the same fixture/model/answer. The streamed answer carries `finish_reason: "stop"` in the same frame. Only `[DONE]` and EOF are held back. The two fast buffered controls hide the worker's stream methods to exercise Li-Tracker's existing fallback. They get a regular JSON completion from the same handler.

Output times are rounded milliseconds from sending `rescan`, all measured on the host with `performance.now()`:

- `rpc`: host receives the generation RPC. `firstByte`: first response body bytes observed on the fetch reader (not a packet timestamp).
- `answer`: host forwards the answer token or the buffered response. `endSent`: fixture enqueues `[DONE]` and closes; not applicable to buffered JSON. `terminal`: host forwards `done` or the buffered response.
- `preview`: first answer-bearing `scan_preview` at the journal message boundary. This can be an unvalidated prefix even when it looks complete.
- `final`: the last answer-checked snapshot received before `merging`. `queryState` validates and merges before `onFinal` flushes that snapshot. Thus `terminal` and `final` bound validation, not including storage. The two preview timestamps can coincide.
- `write`: checked state stored in the fake journal and `journal`: subsequent state message received for the journal. Neither measures browser paint or real disk latency.

The probe checks route selection, one upstream call and one write per scan, expected content and event order. Each delayed case must deliver the complete preview before the end marker, but must not forward the terminal response until the fixture sends that marker. This is a timing diagnostic, not a latency benchmark or a test that waits for the configured deadline.

## Observations on v1.3.0 (`97860421`)

One run with Bun 1.5.0, in ms from rescan, with one request and one journal write per row. `final` is an upper bound on validation. The hold column delays only the end marker and EOF, **not** the answer or the native finish reason.

| Route | Limit (s) | Hold (ms) | RPC | First bytes | Answer | Preview | Terminal | Final | Write | Journal |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| rawStream | 90 | 0 | 48 | 88 | 90 | 94 | 91 | 94 | 98 | 100 |
| quietStream | 90 | 0 | 51 | 61 | 62 | 68 | 63 | 68 | 74 | 76 |
| rawStream | 600 | 0 | 49 | 55 | 55 | 60 | 56 | 60 | 65 | 68 |
| quietStream | 600 | 0 | 49 | 55 | 55 | 60 | 56 | 60 | 65 | 67 |
| rawStream | 90 | 400 | 62 | 68 | 69 | 206 | 470 | 474 | 481 | 484 |
| quietStream | 90 | 400 | 49 | 56 | 56 | 193 | 473 | 477 | 484 | 486 |
| rawStream | 600 | 400 | 48 | 54 | 55 | 192 | 456 | 461 | 468 | 470 |
| quietStream | 600 | 400 | 49 | 57 | 58 | 201 | 459 | 463 | 470 | 472 |
| raw (buffered) | 600 | — | 55 | 72 | 74 | 78 | 74 | 78 | 83 | 86 |
| quiet (buffered) | 600 | — | 48 | 58 | 59 | 63 | 59 | 63 | 68 | 71 |

**Source trace.** Before `1ec9b5c`, tracker calls used buffered `raw` (override) or `quiet` (profile). The live preview change requests a stream if that method exists, even with the preview closed. `bd2305d` changed the request deadline from a fixed 90 seconds and the job deadline to twice the selected limit. Neither timer releases a successful result.

- `src/services/generation/direct-generation.ts` in Lumiverse: raw uses the explicit model and parameters and a user-class lease. Quiet merges the profile preset with the request parameters, selects its effective model, and uses a background-class lease. Both accept the request's `max_tokens: 4000`, reasoning `source: off`, connection ID and cancel signal. The inference scheduler is off by default; if enabled, contention can delay dispatch **before** a provider sees the request. Neither stream service inherently buffers all answer tokens.
- `src/llm/providers/openai-compatible.ts` and `src/llm/provider-sse.ts`: the adapter can forward answer text immediately. It retains `finish_reason` but keeps reading through usage frames until `[DONE]` or EOF. A normal end with no finish reason is an error; an open stream with no end can instead remain pending. These are two different cases. Other provider protocols can have other end signals.
- `src/spindle/worker-host.ts` (`handleGenerationStream`) sends separate `token` and `reasoning` chunks. It sends `done` with the accumulated content only after the provider iterator ends, or `generation_stream_error` on failure. `src/spindle/worker-runtime.ts` (`requestGenerationStream`) waits for chunks by request ID. Abort sends `cancel_generation`; it does not itself resolve the worker's pending read. The tracker races the local signal, ignores late results and never tries a second route. Reasoning-only chunks are not answer text. The runtime API existing is not proof that a different host build handles the RPC; we found no such mismatch in this matched v1.3.0 pair.
- In Li-Tracker, `queryState` checks the terminal reason and usable tracker JSON, merges in memory, then sends the final preview. `scan` verifies the source again, waits for the journal write and publishes state. Recent scans use at most one model request. Full scans can use several serial batches and save only after the last. On `bd2305d` both settings buttons requested full history (`message.full !== false`). The browser wire regression uses four turns that fit two per request: recent now takes one request; full takes two. Retry keeps its original scope.

**Two non-provider reproductions.** On the local 1.3.0 host, the installed tracker manifest said `0.1.0`; its `dist/backend.js` was not the staging implementation. In that bundle `querying` starts *before* card lookup, connection lookup and token counting. We ran a scratch copy of the bundle with two fake messages, in-memory storage, a fast model stub and a token-count promise that never settled. After **600 virtual seconds**, the last status was still `querying`: **1** token-count RPC, **0** model calls, **0** writes. The bundle posts no terminal status until that call returns. No installed storage was read or changed. In staging the corresponding phase is `preparing`. `tests/scan-jobs.test.ts` now covers the separate 15-second token-count limit, explicit retry, and late completion of the original count. Missing tokenizer support still uses the existing estimate.

`tests/browser/scan-wire.html` drops all status and state messages after the mock provider receives the retry, while the backend still commits its answer. The journal continues to show “Waiting for model” although the job has finished. The open journal now reads the chat snapshot after 15 seconds without progress. The test checks that the saved result appears, the old badge does not return on a late event, and no model call is repeated. Cache reads, Stop, and Retry all use the host account and the selected chat.

These runs do not identify the cause of a stall in another installation. They do separate a delay **after** answer text from a delay **before** it. For the next stall, report the scan status line (phase, scope, batch and route). There is no need to open the preview or share its contents.
