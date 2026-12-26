# Activate tracking from saved chat rows

A selector change is not a user send. Lumiverse `InputArea.tsx` writes `is_user`, `name`, and the selected `extra.persona_id` on send. `chats.service.ts` emits `MESSAGE_SENT` after insertion. Spindle can also append rows with `is_user: true`. Its append API sets `extra.spindle_role`; runtime-created rows have no speaker name. `getMessages` keeps the saved name, `is_user`, and `extra` on light reads when `includeExtra` is true.

## Gate and dispatch (`src/backend.ts`)

- Keep one `TurnGate` per verified account and chat. Check ownership with `chats.get(chatId, uid)` and require `chats` and `chat_mutation` before a history read. Never use a journal, selector, request, or interceptor input as proof.
- `gate.check` reads oldest first. It caches the first genuine user or an empty result. `savedUserTurn(chatId, raw)` checks the stored chat ID, row ID, index, `is_user`, role, speaker, text, and exclusion flags. A text message with media counts. A media-only placeholder does not.
- In `chatEvent`, ignore previews, dry runs, and extension-authored sends. For `MESSAGE_SENT`, use `savedUserTurn`, not `storyRole` alone, to recognize a user. Do not copy the event chat ID into a row that lacks it. Recheck storage on incomplete, inserted, or replayed events. An accepted user enables the tracker; it does not count as a reply or start a scan.
- Keep the cached gate check before macro formatting, automatic scans, and automatic illustrations. Do not read storage on the prompt path. Keep independent CYOA instructions, staged preparations, and manual image controls independent of tracker activation.
- For assistant dispatch, keep the same-chat check, the post-gate index check, and reply deduplication. Use `committedReply` to verify the selected saved reply before counting an `ENDED` payload. Ignore aborted, cancelled, quiet, preview, or extension generations. Preserve the existing staged-edit/END ordering.
- Reset the gate and invalidate in-flight snapshots on relevant user edits, inserts, deletes, bulk `CHAT_CHANGED` reattribution (`reattributedUserMessages`), and permission loss. Rebuild only with verified access. Refresh cached macros and drawer state when activation changes. A selector-only change must not invalidate an input, queue a scan, or change a saved identity.

## Bind the scan to its reply

`readTurns` projects `speaker` and optional `personaId` from each genuine user row. It does not keep free-form metadata. Keep the existing first-user boundary and cut the selected history at the counted assistant reply. Select the speaker from that whole committed window, **before** reducing it to changed rows:

```ts
const reply = turns.at(-1)
if (reply?.role !== 'assistant' || reply.index_in_chat === undefined) return
const author = turns.findLast(t => t.role === 'user') ??
  await latestSavedUserBefore(spindle, c.id, reply.index_in_chat)
const persona = await savedPersonaContext(spindle, c.uid, author)
```

Import `latestSavedUserBefore` from `./backend/turn-gate` and `savedPersonaContext` from `./backend/scan`. The fallback checks a bounded tail, then pages by row count if needed. It finds the most recent genuine user **strictly before** this reply. It does not change `gate.first`. Never use the latest user in the entire chat for an older reply.

Use the verified chat for character lookup. Use only `personas.get(savedId, uid)` for the persona card. Keep the saved speaker name even if the card name differs. If the ID, permission, or matching card is missing, use `{name: savedSpeaker}`. Without a saved user, there is no persona context. Never use `personas.getActive`, temporary selections, `active_persona_id`, or a name search.

Bind queued work and cache entries to the original account, chat, revision, selected reply, and author. `sameHistory` compares each saved speaker and persona ID in the window. If the author was outside the window, also compare its `(id, index_in_chat, speaker, personaId)` when checking `lastInput`. Recheck the bound author and card before saving a model result. A reattribution can change the name or ID without changing message text. Discard stale work; do not write an activation flag or erase the journal.
