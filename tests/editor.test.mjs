import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';

const read = (name) => readFile(new URL('../bundle/' + name, import.meta.url), 'utf8');
const [html, script] = await Promise.all([read('index.html'), read('editor.js')]);

test('Given both views, field labels and accessibility references resolve to unique IDs', () => {
  const { document } = parseHTML(html);
  const ids = [...document.querySelectorAll('[id]')].map((element) => element.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const name of ['for', 'aria-labelledby', 'aria-describedby', 'aria-controls']) {
    for (const element of document.querySelectorAll('[' + name + ']')) {
      for (const id of element.getAttribute(name).split(' ')) assert.ok(document.getElementById(id), id);
    }
  }
  for (const field of document.querySelectorAll('#draft input, #draft textarea')) {
    assert.ok(document.querySelector('label[for="' + field.id + '"]'), field.id);
  }
});

// Run only the bundled script. The editor gets no Anna, storage, fetch or module loader.
function mount(overrides = {}) {
  const { document, window } = parseHTML(html);
  runInNewContext(script, { document, URL, location: { protocol: 'file:' }, ...overrides });
  const get = (id) => document.getElementById(id);
  const input = (id, text) => {
    get(id).value = text;
    get(id).dispatchEvent(new window.Event('input', { bubbles: true }));
  };
  return { document, get, input, output: () => get('code').value };
}

test('Given a local file, launch shows a complete example without host scripts or remote resources', () => {
  const { document, get, output, input } = mount();
  assert.deepEqual([...document.querySelectorAll('script')].map((n) => n.getAttribute('src')), ['./editor.js']);
  const resources = () => [...document.querySelectorAll('[src], [href]')].map((n) => n.getAttribute('src') || n.getAttribute('href'));
  const initial = resources();
  assert.ok(initial.every((path) => path.startsWith('./') || path.startsWith('#')));
  assert.equal(get('audits').hidden, true);
  assert.match(get('search-title').textContent, /Drift Journal/);
  assert.match(get('url-note').textContent, /example URLs/);
  assert.equal(get('card-title').textContent, get('search-title').textContent);
  assert.match(output(), /summary_large_image/);
  assert.doesNotMatch(output(), /coast\.svg/);
  assert.equal(get('copy').disabled, false);
  input('image-url', 'https://images.example/other.png');
  input('page-url', 'https://pages.example/item');
  assert.deepEqual(resources(), initial);
  assert.equal(get('share-host').textContent, 'pages.example');
  get('open-audits').click();
  assert.match(get('host-note').textContent, /inside Anna/);
  assert.equal(get('studio').hidden, false);
  assert.match(output(), /other\.png/);
  assert.doesNotMatch(mount().output(), /other\.png/);
});

test('Given clear, undo and whitespace edits, empty drafts generate no default tags', () => {
  const { get, input, output } = mount();
  const example = output();
  get('reset').click();
  assert.equal(output(), '');
  assert.equal(get('reset').textContent, 'Undo clear');
  assert.equal(get('copy').disabled, true);
  assert.equal(get('download').disabled, true);
  assert.equal(get('art').hidden, true);
  get('reset').click();
  assert.equal(output(), example);
  get('reset').click();
  input('title', '   ');
  input('description', '\n \t ');
  assert.equal(output(), '');
  assert.match(get('feedback').textContent, /generate tags/);
  assert.equal(get('reset').textContent, 'Load example');
  get('reset').click();
  assert.equal(output(), example);
});

test('Given markup and entities, preview is literal and every tag context is escaped once', () => {
  const { get, input, output } = mount();
  const payload = `</title><img src=x onerror="x">&'&amp;`;
  const escaped = '&lt;/title&gt;&lt;img src=x onerror=&quot;x&quot;&gt;&amp;&#39;&amp;amp;';
  for (const field of ['title', 'description', 'share-title', 'share-description', 'alt']) input(field, payload);
  assert.equal(get('search-title').textContent, payload);
  assert.equal(get('card-description').textContent, payload);
  assert.deepEqual([...get('proofs').querySelectorAll('img,script,[onerror]')].map(n => n.id), ['local-art']);
  assert.equal(get('local-art').hasAttribute('src'), false);
  assert.ok(output().startsWith('<title>' + escaped + '</title>'));
  assert.equal(output().split(escaped).length - 1, 8);
  assert.doesNotMatch(output(), /<img|onerror="x"/);
  input('page-url', 'https://docs.example/a?a=1&b=2');
  input('image-url', 'https://docs.example/hero.png?a=1&b=2');
  assert.match(get('url-note').textContent, /private values/);
  assert.ok(output().includes('<link rel="canonical" href="https://docs.example/a?a=1&amp;b=2">'));
  assert.equal(output().split('a=1&amp;b=2').length - 1, 4);
});

test('Given a local image, no file information enters tags and clearing revokes the preview', () => {
  const revoked = [];
  class PreviewUrl extends URL {
    static createObjectURL() { return 'blob:private-image'; }
    static revokeObjectURL(url) { revoked.push(url); }
  }
  const { document, get, output } = mount({ URL: PreviewUrl });
  const saved = output();
  const picker = get('photo');
  const choose = (type, size) => {
    picker.files = [{type, size, name: 'private.jpg'}];
    picker.dispatchEvent(new document.defaultView.Event('change'));
  };
  choose('image/svg+xml', 10);
  assert.match(get('photo-status').textContent, /PNG/);
  choose('image/png', 6000000);
  assert.equal(get('local-art').hasAttribute('src'), false);
  choose('image/png', 100);
  get('local-art').onload();
  assert.equal(get('local-art').hidden, false);
  assert.equal(output(), saved);
  get('reset').click();
  assert.deepEqual(revoked, ['blob:private-image']);
  assert.equal(get('local-art').hasAttribute('src'), false);
});

test('Given invalid URL schemes or credentials, omit their tags, warn, and recover on correction', () => {
  const { get, input, output } = mount();
  input('alt', 'Two sails');
  for (const bad of ['javascript:void(0)', 'data:image/png,abc', '//host.example', 'https://', 'https://u:p@host.example', 'http://bad host/', 'https:\\\\path', 'file:///tmp/x']) {
    input('page-url', bad);
    input('image-url', bad);
    assert.doesNotMatch(output(), /canonical|og:url|:image|Two sails|summary_large_image/);
    assert.match(output(), /name="twitter:card" content="summary"/);
    assert.equal(get('page-url').getAttribute('aria-invalid'), 'true');
    assert.match(get('image-error').textContent, /omitted/);
    assert.equal(get('art').hidden, true);
  }
  input('page-url', 'https://page.example/');
  input('image-url', 'https://img.example/cover');
  assert.equal(get('page-error').textContent, '');
  assert.equal(get('art').hidden, false);
  assert.match(output(), /property="og:image:alt" content="Two sails"/);
});

test('Given custom social text, only sharing changes and clearing restores linked values', () => {
  const { get, input, output } = mount();
  get('reset').click();
  input('title', '  A 🌊  ');
  input('description', 'First\nline.');
  input('share-title', 'Send this');
  input('share-description', 'Just for friends');
  assert.equal(get('search-title').textContent, 'A 🌊');
  assert.equal(get('title-count').textContent, '3 / 60');
  assert.equal(get('search-description').textContent, 'First line.');
  assert.match(output(), /<title>A 🌊<\/title>/);
  assert.match(output(), /og:title" content="Send this"/);
  assert.match(output(), /twitter:description" content="Just for friends"/);
  input('share-title', '');
  input('share-description', '');
  input('title', 'a'.repeat(61));
  assert.match(get('title-count').textContent, /May clip/);
  assert.equal(get('card-title').textContent, 'a'.repeat(61));
  assert.equal(get('card-description').textContent, 'First line.');
  assert.doesNotMatch(output(), /friends|Send this|drift.example/);
});

test('Given clipboard access or denial, copy exact tags or expose a manual fallback', async () => {
  let copied;
  const ui = mount({ navigator: { clipboard: { writeText: async (text) => { copied = text; } } } });
  ui.input('title', 'Salt & sun');
  ui.get('copy').click();
  await new Promise(setImmediate);
  assert.equal(copied, ui.output());
  assert.match(copied, /Salt &amp; sun/);
  assert.equal(ui.get('feedback').textContent, 'Tags copied.');
  const denied = mount({ navigator: { clipboard: { writeText: async () => { throw Error('Denied'); } } } });
  denied.get('copy').click();
  await new Promise(setImmediate);
  assert.equal(denied.get('code').hidden, false);
  assert.equal(denied.get('toggle-code').getAttribute('aria-expanded'), 'true');
  assert.match(denied.get('feedback').textContent, /Copy command/);
  denied.get('toggle-code').click();
  assert.equal(denied.get('code').hidden, true);
});

test('Given a pending clipboard write, editing prevents a stale success message', async () => {
  let finish;
  const pending = new Promise((resolve) => { finish = resolve; });
  const ui = mount({ navigator: { clipboard: { writeText: () => pending } } });
  ui.get('copy').click();
  ui.input('title', 'Newer draft');
  finish();
  await new Promise(setImmediate);
  assert.equal(ui.get('feedback').textContent, '');
  assert.match(ui.output(), /<title>Newer draft<\/title>/);
});

test('Given a text download, the payload matches the code view and the local object URL is released', async () => {
  let file, released, clicked;
  class LocalURL extends URL {
    static createObjectURL(blob) { file = blob; return 'blob:local'; }
    static revokeObjectURL(url) { released = url; }
  }
  const ui = mount({ URL: LocalURL, Blob, setTimeout: (fn) => fn() });
  const create = ui.document.createElement.bind(ui.document);
  ui.document.createElement = (tag) => {
    const node = create(tag);
    if (tag === 'a') node.click = () => { clicked = [node.href, node.download]; };
    return node;
  };
  ui.input('description', 'A < B');
  ui.get('download').click();
  assert.deepEqual(clicked, ['blob:local', 'stacklens-tags.txt']);
  assert.equal(file.type, 'text/plain;charset=utf-8');
  assert.equal(await file.text(), ui.output());
  assert.match(ui.output(), /A &lt; B/);
  assert.equal(released, 'blob:local');
});
