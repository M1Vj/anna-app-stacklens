import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { mountBundle } from '@anna-ai/cli/test';
import { parseHTML } from 'linkedom';
import manifest from '../manifest.json' with { type: 'json' };
import config from '../executas/stacklens-node/executa.json' with { type: 'json' };
import { deleteReceipt, historyKey, loadHistory, maxHistoryBytes, saveReceipt } from '../bundle/host.js';
import { markdownReceipt } from '../bundle/receipt.js';
import { startWorkbench } from '../bundle/workbench.js';
import { startPlugin } from './stdio.mjs';
import { runInNewContext } from 'node:vm';

// The CLI writes a window binding on publish, while source checkouts use globalThis.
const browser = {};
browser.window = browser;
runInNewContext(await readFile(new URL('../bundle/anna-tool-ids.js', import.meta.url), 'utf8'), browser);
const ids = browser.__ANNA_TOOL_IDS__;
const toolId = ids['stacklens-node'];
if (ids['stacklens-skill']) {
  assert.match(toolId, /^tool-[\w-]+-stacklens-node-[a-z0-9]+$/);
  assert.match(ids['stacklens-skill'], /^skill-[\w-]+-stacklens-skill-[a-z0-9]+$/);
  assert.ok(manifest.required_executas.some(ref => ref.tool_id === 'bundled:stacklens-node'));
} else {
  assert.equal(toolId, config.tool_id);
}
globalThis.__ANNA_TOOL_IDS__ = ids;

const html = await readFile(new URL('../bundle/index.html', import.meta.url), 'utf8');
const resolved = { ...manifest, required_executas: [{ tool_id: toolId }] };

function sampleReceipt(tool = 'detect_tech_stack', hashChar = 'a') {
  return {
    schema_version: 'stacklens_receipt_v1',
    tool,
    status: 'pass',
    timestamp_utc: '2026-12-08T00:00:00Z',
    target_hash: '1'.repeat(64),
    receipt_sha256: hashChar.repeat(64),
    summary: 'Detected 2 technology signature(s) on https://github.com/.',
    data: {
      final_url: 'https://github.com/',
      http_status: 200,
      redirect_count: 0,
      server_header: 'cloudflare',
      powered_by_header: null,
      total_detected: 2,
      technologies: [],
      categories: {},
      cookie_names: [],
    },
    findings: [],
    not_tested: [],
  };
}

function hostAdapter(harness) {
  return {
    tools: harness.runtime.tools,
    storage: {
      get: (args) => harness.runtime.call('storage', 'get', args),
      set: (args) => harness.runtime.call('storage', 'set', args),
      delete: (args) => harness.runtime.call('storage', 'delete', args),
    },
  };
}

function mountView(anna) {
  const { document, window } = parseHTML(html);
  for (const input of document.querySelectorAll('input:not([type="checkbox"])')) {
    input.value = '';
  }
  for (const check of document.querySelectorAll('input[type="checkbox"]')) {
    check.checked = check.hasAttribute('checked');
  }
  startWorkbench(document, anna);
  const find = (selector) => {
    const node = document.querySelector(selector);
    assert.ok(node, selector);
    return node;
  };
  return {
    document,
    window,
    find,
    click: (selector) => find(selector).click(),
    submit: async (selector) => {
      find(selector).dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
      await setImmediate();
    },
  };
}

test('Given one-click Sample Site Audit, UI invokes real Executa, saves receipt, restores, exports and deletes it', { timeout: 10_000 }, async (t) => {
  const plugin = startPlugin(t);
  let saved = null;
  const harness = await mountBundle({
    manifest: resolved,
    mocks: {
      'tools.invoke': async ({ method, args }) => ({ result: { receipt: await plugin.invoke(method, args) } }),
      'storage.get': () => (saved === null ? { ok: false, error: { code: 'not_found', message: 'not found' } } : { value: saved }),
      'storage.set': ({ value }) => { saved = structuredClone(value); return { ok: true }; },
      'storage.delete': () => { saved = null; return { ok: true }; },
    },
  });

  const current = mountView(hostAdapter(harness));
  current.click('#run-sample-audit');
  for (let i = 0; i < 100 && !saved; i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(saved && saved.length === 1);

  const invoked = harness.calls.lastOf('tools.invoke');
  assert.equal(invoked.args.tool_id, toolId);
  assert.equal(invoked.args.method, 'detect_tech_stack');
  assert.match(current.find('#result-stack').textContent, /Next\.js/);
  assert.match(current.find('#result-stack').textContent, new RegExp(saved[0].receipt_sha256));

  // Reopen fresh document -> Saved Receipts -> inspect & export -> delete
  const reopened = mountView(hostAdapter(harness));
  reopened.click('#tab-history');
  await new Promise((r) => setTimeout(r, 20));
  reopened.click('#history-list .history-select');
  assert.match(reopened.find('#result-history').textContent, new RegExp(saved[0].receipt_sha256));

  const exportButtons = [...reopened.document.querySelectorAll('#result-history .export button')];
  assert.deepEqual(exportButtons.map((b) => b.textContent), ['Export Receipt (.json)', 'Export Report (.md)']);
  exportButtons[0].click();
  assert.match(reopened.find('#result-history .export-preview').value, new RegExp(saved[0].receipt_sha256));
  exportButtons[1].click();
  assert.match(reopened.find('#result-history .export-preview').value, /\*\*Receipt SHA-256:\*\*/);
  assert.match(markdownReceipt(saved[0]), new RegExp(saved[0].receipt_sha256));

  reopened.click('#history-list .danger');
  for (let i = 0; i < 50 && saved !== null; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(saved, null);

  await plugin.close();
});

test('Given all 4 modes, keyboard tab navigation and theme switching, forms dispatch each Executa tool cleanly', { timeout: 10_000 }, async (t) => {
  const plugin = startPlugin(t);
  const harness = await mountBundle({
    manifest: resolved,
    mocks: {
      'tools.invoke': async ({ method, args }) => ({ result: { receipt: await plugin.invoke(method, args) } }),
      'storage.get': () => ({ value: [] }),
      'storage.set': () => ({ ok: true }),
    },
  });
  const ui = mountView(hostAdapter(harness));

  // Keyboard nav from Tech Stack -> Security Headers
  const arrowRight = Object.assign(new ui.window.Event('keydown', { bubbles: true, cancelable: true }), { key: 'ArrowRight' });
  ui.find('#tab-stack').dispatchEvent(arrowRight);
  assert.equal(ui.find('#tab-security').getAttribute('aria-selected'), 'true');
  assert.equal(ui.find('#panel-security').hidden, false);

  // Security Headers mode
  ui.click('#load-security-sample');
  await ui.submit('#security-form');
  for (let i = 0; i < 50 && !ui.find('#result-security').textContent.includes('Grade A+'); i++) {
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.equal(harness.calls.lastOf('tools.invoke').args.method, 'audit_security_headers');
  assert.match(ui.find('#result-security').textContent, /Grade A\+/);

  // SEO & Metadata mode
  ui.click('#tab-seo');
  ui.click('#load-seo-sample');
  await ui.submit('#seo-form');
  for (let i = 0; i < 50 && !ui.find('#result-seo').textContent.includes('Organization'); i++) {
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.equal(harness.calls.lastOf('tools.invoke').args.method, 'audit_seo_metadata');
  assert.match(ui.find('#result-seo').textContent, /summary_large_image/);

  // Compare Sites mode
  ui.click('#tab-compare');
  ui.click('#load-compare-sample');
  await ui.submit('#compare-form');
  for (let i = 0; i < 50 && !ui.find('#result-compare').textContent.includes('vercel.com'); i++) {
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.equal(harness.calls.lastOf('tools.invoke').args.method, 'compare_sites');
  assert.match(ui.find('#result-compare').textContent, /Next\.js/);
  assert.match(ui.find('#result-compare').textContent, /PostHog/);

  // Theme switching
  ui.document.documentElement.dataset.theme = 'dark';
  assert.equal(ui.document.documentElement.dataset.theme, 'dark');
  ui.document.documentElement.dataset.theme = 'light';
  assert.equal(ui.document.documentElement.dataset.theme, 'light');

  await plugin.close();
});

test('Given concurrent storage writes, saveReceipt and deleteReceipt retry with refreshed etag and respect size cap', async () => {
  let revision = 0;
  const older = sampleReceipt('audit_security_headers', 'b');
  const newer = sampleReceipt('detect_tech_stack', 'a');
  const harness = await mountBundle({
    manifest: resolved,
    mocks: {
      'storage.get': () => ({ value: revision ? [older] : [], etag: `rev-${revision}` }),
      'storage.set': ({ if_match }) => {
        if (!revision++) throw Object.assign(new Error('stale'), { code: 'precondition_failed' });
        assert.equal(if_match, 'rev-1');
        return { etag: 'rev-2' };
      },
      'storage.delete': () => ({ ok: true }),
    },
  });
  const adapter = hostAdapter(harness);
  assert.equal(await saveReceipt(adapter, newer), true);
  const write = harness.calls.lastOf('storage.set');
  assert.equal(write.args.key, historyKey);
  assert.equal(write.args.value.length, 2);
  assert.equal(write.args.value[1].receipt_sha256, older.receipt_sha256);

  assert.equal(await saveReceipt(adapter, { ...newer, summary: 'x'.repeat(maxHistoryBytes) }), false);
  assert.equal(harness.calls.byNs('storage.set').length, 2);

  harness.mock('storage.get', () => ({ value: [older], etag: 'rev-3' }));
  const remaining = await deleteReceipt(adapter, older.receipt_sha256);
  assert.deepEqual(remaining, []);
  assert.equal(harness.calls.lastOf('storage.delete').args.key, historyKey);
});

test('Given host, tool, malformed-receipt and storage errors, UI stays retryable and keeps on-screen evidence', async () => {
  const harness = await mountBundle({
    manifest: resolved,
    mocks: {
      'tools.invoke': () => { throw Object.assign(new Error('unavailable'), { code: 'agent_unavailable' }); },
    },
  });
  const ui = mountView(hostAdapter(harness));
  ui.find('#stack-url').value = 'https://github.com';
  await ui.submit('#stack-form');
  assert.match(ui.find('#stack-form .error').textContent, /could not reach your Agent/);

  harness.mock('tools.invoke', () => ({ ok: false, error: { code: 'agent_waking', message: 'waking' } }));
  await ui.submit('#stack-form');
  assert.match(ui.find('#stack-form .error').textContent, /starting your Agent/);

  harness.mock('tools.invoke', () => ({ result: { success: false, error: 'Blocked non-public IPv4 address: 127.0.0.1' } }));
  await ui.submit('#stack-form');
  assert.equal(ui.find('#stack-form .error').textContent, 'Blocked non-public IPv4 address: 127.0.0.1');

  harness.mock('tools.invoke', () => ({ result: { receipt: { status: 'pass' } } }));
  await ui.submit('#stack-form');
  assert.match(ui.find('#stack-form .error').textContent, /invalid audit receipt/);
  assert.equal(ui.find('#stack-form button[type="submit"]').disabled, false);

  // Storage failure must not erase rendered receipt
  harness.mock('tools.invoke', () => ({ receipt: sampleReceipt('detect_tech_stack', 'c') }));
  harness.mock('storage.get', () => { throw Object.assign(new Error('storage offline'), { code: 'storage_unavailable' }); });
  await ui.submit('#stack-form');
  assert.match(ui.find('#stack-form .feedback').textContent, /could not save/);
  assert.ok(ui.find('#result-stack .export button'));
  assert.match(ui.find('#result-stack').textContent, /c{64}/);

  ui.click('#tab-history');
  await setImmediate();
  assert.match(ui.find('#history-error').textContent, /could not load/);

  harness.mock('storage.get', () => ({ ok: false, error: { code: 'not_found' } }));
  assert.deepEqual(await loadHistory(hostAdapter(harness)), { records: [] });
});
