# Mobile journal preview

From the repository root, run:

```sh
bun build preview/main.ts --target browser --outfile preview/bundle.js
python -m http.server 48731 --bind 127.0.0.1 --directory preview
```

Open `http://127.0.0.1:48731` at a width of 320 or 390 CSS pixels. This is a mock Spindle chat, not a live Lumiverse session. The standalone preview uses an in-memory chat and has no providers. To stop the server, press Ctrl+C.

- Tap the compass above the composer. The mock host opens the registered drawer. The journal starts on **Overview**. Swipe the section tabs, drag them with a mouse, or use the arrow buttons. With a tab focused, use Left, Right, Home or End. On a touch screen, swipe across a card to change sections, or swipe up to read more. **Close** returns to the chat.
- In **Settings**, turn off **Floating journal button**. Open the journal from **Extras** to restore it. This preference persists in this browser.
- Use **Theme** for the alternate color scheme. Focus the draft to simulate an open keyboard. The compass is available in both narrow and wide chats. It disappears while the keyboard or drawer is open.
- Use `/?no-panels` to withhold `ui_panels`, or `/?empty` to inspect a chat with no recorded data. Use `/?track=weather,personaStats` to keep only those 2 trackers active, or `/?track=` to turn all trackers off. The mock keeps the recorded data in each case.
- To check the combined flow once, use a fresh browser profile and open `/?track=weather&choice`. In the browser console, run `await (await import('./combined-check.js')).checkCombined()`. This uses a mock composer. It checks Extras, a compass drag and tap, the filtered Overview, and a single send from 2 choice controls.
- Open `/?scan` for a simulated slow scan. **Stop scan** waits for the mock backend. **Retry scan** starts a new simulated job. To check both controls, reload this URL and run `await (await import('./scan-check.js')).checkScan()` in the console. For the automated 320 and 390 px check, run `python tests/browser/check-scan-controls.py` from the repository root.
- To check the journal layout, filters, keyboard controls, and spoiler guard, open the browser console and run `await (await import("./journal-checks.js")).checkJournal()`. Run the check at 320 px, 390 px, and desktop width with the sample URLs above.
