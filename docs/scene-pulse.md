# Scene Pulse: what the band means

Pulse compares exchanges, not people. It uses up to 24 selected story rows after the chat’s saved-first-user gate, and up to 8 adjacent assistant/user pairs. The current user reply belongs in that window. The first 3 short replies alone are never enough. The older part must have at least 2 comparison replies; the lower median must be at least 4 words. Each of the latest 3 replies must be at most half that median.

For **Repeating**, one of two checks must also pass:

- Each recent reply is a whole acknowledgment or request to continue, and the 3 preceding assistant turns share most of a small sample of word pairs. A question or choice menu excludes that turn from this check.
- All 3 turns end with the same open question, and all 3 replies ask what happens next. Answering a question or agreeing does not qualify.

Short actions, numbered choices, and active banter are not neutral acknowledgments. A recent explicit pace request or boundary suppresses a nudge. The local rules recognize common English phrases, not intent or all languages. They can miss a paraphrased loop or a pace preference. A band is not a rating of the player. Known reasoning, tracker and choice blocks are removed; ambiguous markup or rows over 4,096 characters are gaps. A cold or broken window can show **Learning**. **Pause 3 sends** takes priority without requiring any explanation.

## Chat pace in Nudge mode

Off is the default mode. Observe shows the band without sending a note. In Nudge mode, **Chat pace** controls direction for this chat. Changing it does not change the band or start a generation.

| Chat pace | Automatic direction on a new saved user send |
| --- | --- |
| Auto (default) | Only when the band is Repeating. Use the detector’s suggestion for that loop. |
| Hold | Stay in the current moment. Show one immediate detail without moving forward. A loop is not required. |
| Advance | Show one small consequence of an action already taken. Leave the player’s decision open. A loop is not required. |
| Neutral | None, even when the band is Repeating. |

**Direct next reply** is an explicit, one-time request. It uses Hold or Advance if selected. With Auto or Neutral, it asks for one small consequence. It can bypass the cooldown, not a user limit. **Pause 3 sends** cancels the request and pauses automatic notes now and for the next 3 saved user sends. An added note starts the same cooldown. A pace change cancels pending directions; it does not start a new send or reset the cooldown.

**Queued note** is the exact text planned for a normal prompt, not proof of delivery. **Last added to prompt** is the exact text the interceptor added and the saved user row index at that time. A skipped request does not replace this record. Neither label means the model received or followed the note. Plot cues, macros and the stored Writer Brief do not carry the pace note.

## Why the next normal prompt can receive the nudge

Checked against the local Lumiverse source at `97860421`:

1. `src/services/chats.service.ts` emits `MESSAGE_SENT` **after** insertion. A verified account/chat window accepts the new genuine row before the extension's asynchronous scan queue. On hosts with `chat-lean-messages-v1`, selection or enabling Pulse warms the window with a bounded tail read. On older hosts Pulse learns from new events rather than requesting a full transcript. Selecting a chat, loading history, an edit, and switching swipes do not authorize an automatic nudge.
2. `src/services/generate.service.ts` stages an empty assistant row for a normal send, excludes it from assembly, and emits `GENERATION_STARTED` before assembly. That placeholder is not a beat. The saved edit which fills it can supply evidence on the following user send. Use the selected row's `content`, never a rejected swipe, streaming token, or draft. Recompute after changes; never advance the send clock on an edit.
3. The existing interceptor runs after preset/macros resolve. `src/spindle/worker-host.ts` projects `__isChatHistory`, `sourceMessageId`, and `sourceIndexInChat` on real history entries. Pulse matches the final marked user row to the one in its verified window. It does not examine prompt prose for evidence or wait for a scan, model, or history read. There is no Pulse macro, so using `{{li_tracker}}` or `{{li_brief}}` will not duplicate a nudge.
4. The host at this revision supplies `dryRun`; the Spindle type declares `isDryRun` and `generationId`. Pulse requires an explicit false live/preview flag, rejects conflicts, and does not require a generation ID. Quiet, continue, swipe, regenerate, impersonate, preview, and unmarked prompts get no note. A real normal assembly spends one nudge for its specific saved user row. An error or stop after assembly does not replay it, and the UI does not claim that a model saw or followed it.

If the cache or event arrives too late, the preset omits the matching history row, or the host does not identify live assembly, Pulse skips that request. It never applies a stale recommendation one turn later. Manual requests also require verified context and a normal prompt. Changing the selected swipe cancels a queued direction, even if the new swipe has the same words. A delayed manual request cannot move to another saved row or undo a newer selection. A staged player choice takes priority.

The account’s mode and the chat’s pace are saved separately. The clock, evidence, requests and last-added record stay in memory for the account and chat. Turning Pulse or Master off clears that window, not the saved pace. The pace note uses fixed text. No story text or delivery record is written to Pulse storage.
