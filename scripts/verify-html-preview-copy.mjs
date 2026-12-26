// Opt-in browser acceptance against a fresh, loopback-only ClawStash instance.
// These globals are used only inside Playwright browser callbacks.
/* global document, window, isSecureContext */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const hostname = 'preview-copy.test';
const target = 'pré:note.1';
const expected = '  Example & text\nsecond line: café  ';
const secondText = 'Another example.';
const foldedText = 'Text from the other preview.';
const stashName = 'HTML preview example';
const report = `<!doctype html><html lang="en"><body>
  <button id="copy" type="button" data-clawstash-copy="${target}" disabled>
    <span data-clawstash-copy-label>Copy example</span>
  </button>
  <details id="copy-summary"><summary>
    <button id="second" type="button" data-clawstash-copy="second-text" disabled>
      <span aria-hidden="true">+</span><span data-clawstash-copy-label>Copy another example</span>
    </button>
  </summary></details>
  <p data-clawstash-copy-fallback="second-text">Summary hint</p>
  <button id="blank" type="button" data-clawstash-copy="blank-text" disabled>Blank</button>
  <button id="unmarked" type="button" disabled>Unmarked</button>
  <div hidden><button type="button" data-clawstash-copy="hidden-text" disabled>Hidden</button></div>
  <div inert><button id="inert" type="button" data-clawstash-copy="inert-text" disabled>Inert</button></div>
  <p data-clawstash-copy-fallback="hidden-text">Hidden hint</p>
  <p data-clawstash-copy-fallback="inert-text">Inert hint</p>
  <button id="cr" type="button" data-clawstash-copy="cr-text" disabled>Copy CR text</button>
  <span role="status" data-clawstash-copy-status="cr-text"></span>
  <span role="status" data-clawstash-copy-status="${target}"></span>
  <p data-clawstash-copy-fallback="${target}">Open the text to copy it manually.</p>
  <details id="payload"><summary>Read text</summary><pre id="${target}">  Example &amp; <b>text</b>\nsecond line: café  </pre>
    <pre id="second-text">${secondText}</pre><pre id="blank-text"> &#9; </pre>
    <pre id="hidden-text">Hidden example</pre><pre id="inert-text">Inert example</pre>
    <pre id="cr-text">First&#13;second</pre></details>
</body></html>`;
const foldedReport = `<!doctype html><html lang="en"><body>
  <details><summary>Show copy control</summary>
    <button type="button" data-clawstash-copy="folded-text" disabled>Copy folded text</button>
    <pre id="folded-text">${foldedText}</pre>
  </details>
  <span role="status" data-clawstash-copy-status="folded-text"></span>
  <p data-clawstash-copy-fallback="folded-text">Open the details to copy manually.</p>
  <p data-clawstash-copy-fallback>Manual copy is available in the details.</p>
</body></html>`;

function startApp(dir, children) {
  const child = spawn(
    process.execPath,
    ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', '0'],
    {
      env: {
        PATH: process.env.PATH,
        HOME: dir,
        TMPDIR: dir,
        NEXT_TELEMETRY_DISABLED: '1',
        DATABASE_PATH: join(dir, 'test.db'),
        NO_COLOR: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  children.push(child);
  return new Promise((resolve, reject) => {
    let output = '';
    const timeout = setTimeout(
      () => reject(new Error(`Next.js did not start:\n${output}`)),
      60_000,
    );
    const onOutput = (chunk) => {
      output = (output + chunk).slice(-8000);
      const match = /http:\/\/(?:localhost|127\.0\.0\.1):(\d+)/.exec(output);
      if (match && output.includes('Ready')) {
        clearTimeout(timeout);
        resolve(Number(match[1]));
      }
    };
    child.stdout.setEncoding('utf8').on('data', onOutput);
    child.stderr.setEncoding('utf8').on('data', onOutput);
    child.once('error', (err) => {
      clearTimeout(timeout);
      reject(err);
    });
    child.once('exit', (code) => {
      clearTimeout(timeout);
      reject(new Error(`Next.js exited (${code}):\n${output}`));
    });
  });
}

async function httpsRelay(dir, port, servers) {
  const keyFile = join(dir, 'tls.key');
  const certFile = join(dir, 'tls.crt');
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-subj',
      `/CN=${hostname}`,
      '-addext',
      `subjectAltName=DNS:${hostname}`,
      '-keyout',
      keyFile,
      '-out',
      certFile,
    ],
    { stdio: 'ignore' },
  );
  const [key, cert] = await Promise.all([readFile(keyFile), readFile(certFile)]);
  const publicKey = new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' });
  const pin = createHash('sha256').update(publicKey).digest('base64');
  const server = createServer({ key, cert }, (req, res) => {
    const upstream = request(
      {
        hostname: '127.0.0.1',
        port,
        path: req.url,
        method: req.method,
        headers: { ...req.headers, host: `127.0.0.1:${port}` },
      },
      (response) => {
        res.writeHead(response.statusCode, response.headers);
        response.pipe(res);
      },
    );
    upstream.once('error', () => res.destroy());
    req.pipe(upstream);
  });
  servers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { origin: `https://${hostname}:${server.address().port}`, pin };
}

async function paste(page) {
  await page.evaluate(() => {
    const sink = document.createElement('textarea');
    sink.id = 'preview-copy-test-paste';
    sink.style.cssText = 'position:fixed;bottom:0;left:0;opacity:0';
    document.body.append(sink);
  });
  const sink = page.locator('#preview-copy-test-paste');
  try {
    await sink.press('Control+V');
    return await sink.inputValue();
  } finally {
    await sink.evaluate((element) => element.remove());
  }
}

async function instrumentWrites(page) {
  await page.evaluate(() => {
    const calls = { modern: 0, legacy: 0, mode: 'normal' };
    window.previewCopyCalls = calls;
    const execCommand = document.execCommand.bind(document);
    document.execCommand = (command, ...args) => {
      if (command === 'copy') {
        calls.legacy++;
        if (calls.mode === 'return-false') return false;
        if (calls.mode === 'throw') throw new Error('Copy unavailable');
      }
      return execCommand(command, ...args);
    };
    if (navigator.clipboard) {
      const writeText = navigator.clipboard.writeText.bind(navigator.clipboard);
      navigator.clipboard.writeText = (text) => {
        calls.modern++;
        if (calls.mode === 'hold-success') {
          calls.mode = 'normal';
          // Perform the native write under the original click; delay only its
          // acknowledgement. This is not a Chromium out-of-order reproduction.
          let release;
          const held = new Promise((resolve) => {
            release = resolve;
          });
          window.finishPreviewCopy = release;
          return writeText(text).then(() => held);
        }
        if (calls.mode === 'defer-modern') {
          calls.mode = 'normal';
          return new Promise((_, reject) => {
            window.finishPreviewCopy = () => reject(new Error('Delayed refusal'));
          });
        }
        if (calls.mode !== 'normal') return Promise.reject(new Error('Copy refused'));
        const state = {
          focused: document.hasFocus(),
          active: document.activeElement?.tagName,
          activation: navigator.userActivation.isActive,
        };
        return writeText(text).catch((error) => {
          window.previewCopyModernError = { ...state, error: String(error) };
          throw error;
        });
      };
    }
  });
}

/** A copy control inside closed details: the hints stand in for it until it can be reached. */
async function checkFolded(context, url, name) {
  const page = await context.newPage();
  await page.goto(`${url}?file=folded.html`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  const frame = page.frameLocator('iframe.html-preview[title="Preview of folded.html"]');
  const folded = frame.locator('details');
  const button = frame.locator('button[data-clawstash-copy="folded-text"]');
  const checkHints = async (state) => {
    for (const id of ['', 'folded-text']) {
      await frame.locator(`[data-clawstash-copy-fallback="${id}"]`).waitFor({ state });
    }
  };
  await button.waitFor({ state: 'attached' });
  assert.equal(await button.isVisible(), false);
  assert.equal(await folded.evaluate((node) => node.open), false);
  await checkHints('visible');
  await folded.locator('summary').click();
  await button.waitFor({ state: 'visible' });
  await checkHints('hidden');
  await button.press('Space');
  await frame
    .getByRole('status')
    .filter({ hasText: /^Copied$/ })
    .waitFor();
  assert.equal(await paste(page), foldedText);
  assert.equal(await folded.evaluate((node) => node.open), true);
  await folded.locator('summary').click();
  await button.waitFor({ state: 'hidden' });
  await checkHints('visible');
  await page.close();
  console.log(`${name}: hint follows the button, including details and summary.`);
}

async function checkOrigin(browser, origin, path, secure) {
  const context = await browser.newContext();
  try {
    // The fixture needs no external network, including the update check.
    await context.route('**/*', (route) => {
      const url = new URL(route.request().url());
      return url.origin === origin && url.pathname !== '/api/version'
        ? route.continue()
        : route.abort();
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('response', (response) => {
      const url = new URL(response.url());
      if (response.status() >= 400) errors.push(`${response.status()} ${url.pathname}`);
    });
    await page.goto(origin + path, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    const iframe = page.locator('iframe.html-preview[title="Preview of example.html"]');
    try {
      await iframe.waitFor({ timeout: 20_000 });
    } catch (error) {
      throw new Error(
        `Preview did not load: ${(await page.locator('body').innerText()).slice(0, 500)}; ${errors.join('; ')}`,
        { cause: error },
      );
    }
    const frame = iframe.contentFrame();
    const button = frame.locator('#copy');
    const second = frame.locator('#second');
    const status = frame.locator(`[data-clawstash-copy-status="${target}"]`);
    const hint = frame.locator(`[data-clawstash-copy-fallback="${target}"]`);
    const text = frame.locator('#payload');
    assert.equal(await page.evaluate(() => isSecureContext), secure);
    assert.equal(await text.evaluate(() => isSecureContext), secure);
    assert.equal(
      await page.evaluate(() => typeof navigator.clipboard),
      secure ? 'object' : 'undefined',
    );
    assert.equal(await iframe.getAttribute('sandbox'), 'allow-same-origin');
    assert.equal(await iframe.getAttribute('allow'), null);
    assert.equal(await frame.locator('#blank').isDisabled(), true);
    assert.equal(await frame.locator('#unmarked').isDisabled(), true);
    await hint.waitFor({ state: 'hidden' });
    await frame
      .locator('[data-clawstash-copy-fallback="second-text"][hidden]')
      .waitFor({ state: 'attached' });
    await frame
      .locator('[data-clawstash-copy-fallback="hidden-text"]')
      .waitFor({ state: 'visible' });
    await frame
      .locator('[data-clawstash-copy-fallback="inert-text"]')
      .waitFor({ state: 'visible' });
    assert.equal(await frame.locator('#inert').isDisabled(), true);

    const distractions = [];
    page.on('framenavigated', () => distractions.push('navigation'));
    page.on('popup', () => distractions.push('popup'));
    page.on('dialog', (dialog) => {
      distractions.push('dialog');
      void dialog.dismiss();
    });
    await instrumentWrites(page);
    const calls = () => page.evaluate(() => window.previewCopyCalls);
    const mode = (value) =>
      page.evaluate((value) => {
        window.previewCopyCalls.mode = value;
      }, value);

    // Pointer activation on a child span reaches the native button. Check
    // actual data via keyboard paste, not Async Clipboard reads or toasts.
    const label = second.locator('[data-clawstash-copy-label]');
    const labelRestored = () => label.filter({ hasText: /^Copy another example$/ }).waitFor();
    await button.locator('span').click();
    await status.filter({ hasText: /^Copied$/ }).waitFor();
    assert.deepEqual(
      await calls(),
      { modern: secure ? 1 : 0, legacy: secure ? 0 : 1, mode: 'normal' },
      JSON.stringify(await page.evaluate(() => window.previewCopyModernError)),
    );
    assert.equal(await button.evaluate((node) => node.ownerDocument.activeElement === node), true);
    assert.equal(await paste(page), expected);
    console.log(
      `${secure ? 'HTTPS (Async Clipboard API)' : 'HTTP (insecure, legacy copy)'}: exact text pasted.`,
    );

    if (secure) {
      await mode('reject-modern');
      // Use a different payload to prove the fallback changed the clipboard.
      await second.click();
      await label.filter({ hasText: /^Copied$/ }).waitFor();
      assert.deepEqual(await calls(), { modern: 2, legacy: 1, mode: 'reject-modern' });
      assert.equal(await paste(page), secondText);
      console.log('HTTPS: rejected modern write fell back to actual clipboard copy.');
      await labelRestored();
    }

    // A real keyboard activation copies a different PRE. A report without a
    // separate status can use its label without replacing adjacent markup.
    await mode('normal');
    await second.press('Space');
    await label.filter({ hasText: /^Copied$/ }).waitFor();
    assert.equal(await second.locator('[aria-hidden]').textContent(), '+');
    assert.equal(await paste(page), secondText);
    await labelRestored();

    for (const failure of ['return-false', 'throw']) {
      await mode(failure);
      const before = await calls();
      await button.click();
      await status.filter({ hasText: /^Copy failed/ }).waitFor();
      await hint.waitFor({ state: 'visible' });
      const after = await calls();
      assert.equal(after.legacy, before.legacy + 1);
      assert.equal(after.modern, before.modern + (secure ? 1 : 0));
      assert.equal(await page.locator('textarea').count(), 0);
      assert.equal(
        await button.evaluate((node) => node.ownerDocument.activeElement === node),
        true,
      );
      assert.equal(await paste(page), secondText);
    }
    await mode('normal');
    await button.click();
    await status.filter({ hasText: /^Copied$/ }).waitFor();
    assert.equal(await paste(page), expected);
    await hint.waitFor({ state: 'hidden' });
    assert.equal(await button.locator('span').textContent(), 'Copy example');
    assert.equal(await text.evaluate((node) => node.open), false);
    assert.equal(await frame.locator('#copy-summary').evaluate((node) => node.open), false);

    const secondCopied = label.filter({ hasText: /^Copied$/ });
    const appButton = page.getByRole('button', { name: stashName });
    const appCopied = page.getByRole('status').filter({ hasText: 'Copied name' });
    const closeNotice = async () => {
      await appCopied.getByRole('button', { name: 'Close' }).click();
      await appCopied.waitFor({ state: 'detached' });
    };
    if (secure) {
      for (const [older, newer, newText, copied, settle] of [
        [button, second, secondText, secondCopied, labelRestored],
        [button, appButton, stashName, appCopied, closeNotice],
        [appButton, second, secondText, secondCopied, labelRestored],
      ]) {
        for (const held of ['hold-success', 'defer-modern']) {
          await mode(held);
          await older.click();
          try {
            const before = await calls();
            assert.equal(before.mode, 'normal');
            // Release after the next handler in its click task, in the parent
            // realm (the preview itself must not run any report scripts).
            const handle = await newer.elementHandle();
            await page.evaluate((el) => {
              el.ownerDocument.defaultView.addEventListener(
                'click',
                () => window.finishPreviewCopy(),
                { once: true },
              );
            }, handle);
            await newer.click();
            await copied.waitFor();
            assert.equal(await paste(page), newText);
            assert.deepEqual(await calls(), { ...before, modern: before.modern + 1 });
          } finally {
            await page.evaluate(() => window.finishPreviewCopy());
          }
          await settle();
        }
      }
      // If A is still in flight after B's click turn, B must fail now. It
      // must never wake later and overwrite an unrelated keyboard copy.
      await mode('defer-modern');
      await button.click();
      try {
        await second.click();
        await label.filter({ hasText: /^Copy failed/ }).waitFor();
        const field = page.locator('body');
        await field.evaluate((body) => {
          const input = document.createElement('textarea');
          input.id = 'independent-copy';
          body.append(input);
        });
        const manual = page.locator('#independent-copy');
        await manual.fill('Independent keyboard copy');
        await manual.press('Control+A');
        await manual.press('Control+C');
        await page.evaluate(() => window.finishPreviewCopy());
        assert.equal(await paste(page), 'Independent keyboard copy');
        await manual.evaluate((el) => el.remove());
      } finally {
        await page.evaluate(() => window.finishPreviewCopy());
      }
      await appButton.click();
      await appCopied.waitFor();
      assert.equal(await paste(page), stashName);
      console.log(
        'HTTPS: real writes with held acknowledgement, refusal, busy failure, independent copy and retry passed.',
      );
    } else {
      await button.click();
      await appButton.click();
      await appCopied.waitFor();
      assert.equal(await paste(page), stashName);
    }

    await mode('reject-modern');
    const beforeCR = await calls();
    await frame.locator('#cr').click();
    await frame
      .locator('[data-clawstash-copy-status="cr-text"]')
      .filter({ hasText: /^Copy failed/ })
      .waitFor();
    assert.deepEqual(await calls(), { ...beforeCR, modern: beforeCR.modern + (secure ? 1 : 0) });
    assert.equal(await paste(page), stashName);
    console.log(
      `${secure ? 'HTTPS' : 'HTTP'}: legacy refusal preserved the clipboard for literal CR.`,
    );

    assert.equal(await iframe.getAttribute('sandbox'), 'allow-same-origin');
    assert.deepEqual(distractions, []);
    assert.deepEqual(errors, []);
    await checkFolded(context, origin + path, secure ? 'HTTPS' : 'HTTP');
    console.log(
      `${secure ? 'HTTPS' : 'HTTP'}: keyboard, refusal, exception, retry, focus and cleanup passed.`,
    );
  } finally {
    await context.close();
  }
}

const { PLAYWRIGHT_MODULE, CHROMIUM_PATH } = process.env;
assert(PLAYWRIGHT_MODULE && CHROMIUM_PATH, 'Set PLAYWRIGHT_MODULE and CHROMIUM_PATH.');
for (const file of ['.env', '.env.local', '.env.production', '.env.production.local']) {
  assert(!existsSync(file), 'Run in a checkout without Next.js environment files.');
}
const { chromium } = await import(PLAYWRIGHT_MODULE);
const dir = await mkdtemp(join(tmpdir(), 'clawstash-preview-copy-'));
const children = [];
const servers = [];
let browser;
try {
  const port = await startApp(dir, children);
  const seeded = await fetch(`http://127.0.0.1:${port}/api/stashes`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: stashName,
      files: [
        { filename: 'example.html', language: 'html', content: report },
        { filename: 'folded.html', language: 'html', content: foldedReport },
      ],
    }),
    signal: AbortSignal.timeout(30_000),
  });
  assert.equal(seeded.status, 201, await seeded.clone().text());
  const { id } = await seeded.json();
  const tls = await httpsRelay(dir, port, servers);
  browser = await chromium.launch({
    executablePath: CHROMIUM_PATH,
    chromiumSandbox: true,
    args: [
      `--host-resolver-rules=MAP ${hostname} 127.0.0.1`,
      '--no-proxy-server',
      // Trust only the generated test key; do not disable certificate checks.
      `--ignore-certificate-errors-spki-list=${tls.pin}`,
    ],
  });
  console.log(`Chromium ${browser.version()}`);
  await checkOrigin(browser, `http://${hostname}:${port}`, `/stash/${id}`, false);
  await checkOrigin(browser, tls.origin, `/stash/${id}`, true);
} finally {
  try {
    await browser?.close();
  } finally {
    for (const server of servers) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
    for (const child of children) {
      if (child.exitCode === null && child.signalCode === null && child.pid) {
        const closed = once(child, 'close');
        child.kill('SIGTERM');
        await closed;
      }
    }
    await rm(dir, { recursive: true, force: true });
  }
}
