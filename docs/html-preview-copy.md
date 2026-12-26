# HTML preview copy buttons

Save the report as an HTML **text** file and open its stash on the tab **Page**. To offer direct copy with a manual fallback, use ordinary HTML:

```html
<button type="button" data-clawstash-copy="pré:note.1" disabled>
  <span data-clawstash-copy-label>Copy example</span>
</button>
<span role="status" data-clawstash-copy-status="pré:note.1"></span>
<p data-clawstash-copy-fallback="pré:note.1">Open “Read text” to copy it manually.</p>
<details>
  <summary>Read text</summary>
  <pre id="pré:note.1">Example text to copy.</pre>
</details>
```

- **Button and target.** A genuine pointer or keyboard activation of an HTML `<button type="button">` opts in only if it has `data-clawstash-copy="ID"`. `ID` is a nonempty, case-sensitive HTML ID without ASCII whitespace. It is matched literally (including Unicode and punctuation) to exactly one element in this preview document, and that element must be an HTML `<pre>` with non-whitespace text. Do not add a selector or fragment prefix. Only the target's `textContent`, including its spaces and line breaks, is copied; never its markup. The `<details>` can stay closed.
- **Availability.** Start valid opted-in buttons with native `disabled` so a reader without this support doesn't get a dead control. Enabling removes `disabled`; it does not change the button's text, `aria-label` or CSS. Author the active accessible name (for example, “Copy example”) from the start, and use `:disabled` for inactive styling. Do not use `aria-disabled="true"` or `inert` for progressive enablement. Invalid or unmarked buttons are left as authored; script-generated clicks do not copy.
- **Feedback.** Optional `data-clawstash-copy-status="ID"` goes on a plain-text `<span>`, `<small>` or `<p>` outside the button and `<pre>`. Use `role="status"` to announce the outcome. If there is no matching status, a single plain-text `<span data-clawstash-copy-label>` inside the button briefly shows the result and then gets its original text back. With a separate status the button label stays unchanged.
- **Manual hint.** Optional `data-clawstash-copy-fallback="ID"` goes on a plain-text `<span>`, `<small>` or `<p>` outside the button and `<pre>`. Use an empty value for a report-wide hint. The viewer hides it only while a matching enabled button is reachable (any such button for a report-wide hint), and shows it again on failure. A closed `<details>` exposes only its visible `<summary>`; opening or closing it updates the hint. The `<pre>` itself need not be visible. Leave the hint visible in the source and don't override `[hidden]` in report CSS.

ClawStash writes in the parent app: it tries the Async Clipboard API (normally HTTPS) and falls back to legacy text copying on plain HTTP or a refusal during the same recent gesture. The legacy path refuses literal carriage returns (`\r`, including CRLF) rather than silently normalizing them. On failure, optional inline feedback points to manual copy. Writes from this app page and its previews do not overlap. If the browser is still processing an earlier click, the latest click can copy as it settles, while focus and user activation remain. Otherwise the new click fails: try again after the first operation finishes. The app never replays a failed click or cancels a write already handed to the browser. Copying never opens the details, displays a dialog, navigates or reads the clipboard. Report scripts remain disabled; the preview sandbox and Content Security Policy are unchanged.

## Browser acceptance

On Linux, use a fresh checkout without `.env` files, Node.js 26, OpenSSL and a full Chromium binary such as Chrome for Testing (not `chrome-headless-shell`, which can refuse the Async Clipboard API). After `npm ci` and `npm run build`, point the test at Chromium and a scratch install of `playwright-core` (not a project dependency):

```bash
tools=$(mktemp -d)
npm install --prefix "$tools" --no-save --no-package-lock playwright-core@1.65.1
PLAYWRIGHT_MODULE="$tools/node_modules/playwright-core/index.mjs" \
  CHROMIUM_PATH=/path/to/chromium node scripts/verify-html-preview-copy.mjs
```

The script starts its own loopback-only app with a disposable database, a generic report and a per-run HTTPS test certificate. It checks actual keyboard paste after real activations on both insecure HTTP and secure HTTPS, without granting clipboard-read permissions. It closes the browser and servers and removes the disposable database and certificate on exit.
