# Mobile journal preview

From the repository root, run:

```sh
bun build preview/main.ts --target browser --outfile preview/bundle.js
python -m http.server 48731 --bind 127.0.0.1 --directory preview
```

Open `http://127.0.0.1:48731` at a width of 320 or 390 CSS pixels. This is a mock Spindle chat, not a live Lumiverse session. The standalone preview uses an in-memory chat and has no providers. To stop the server, press Ctrl+C.

- Tap the compass above the composer. The mock host opens the registered drawer. Use **Journal section** to change views. **Close** returns to the chat.
- In **Settings**, turn off **Floating journal button**. Open the journal from **Extras** to restore it. This preference persists in this browser.
- Use **Theme** for the alternate color scheme. Focus the draft to simulate an open keyboard. The launcher disappears above 768 CSS pixels and while the keyboard is visible.
- Use `/?no-panels` to withhold `ui_panels`, or `/?empty` to inspect a chat with no recorded scene.
