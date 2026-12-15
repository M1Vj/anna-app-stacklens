// A classic script keeps the editor usable directly from file:// without an SDK or a server.
(() => {
  'use strict';

  const example = {
    title: 'A slow weekend on the coast | Drift Journal',
    description: 'Follow a two-day route past quiet coves, tiny fishing villages and a lighthouse at the edge of the Pacific.',
    'page-url': 'https://drift.example/guides/the-coast',
    'image-url': 'https://drift.example/images/coast.jpg',
    'share-title': '', 'share-description': '', alt: '',
  };
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const escape = (text) => text.replace(/[&<>"']/g, (char) => entities[char]);

  function address(value) {
    if (!/^https?:\/\/[^/]/i.test(value) || /[\s\\\u0000-\u001f\u007f]/.test(value)) return null;
    try {
      const url = new URL(value);
      return url.username || url.password ? null : url;
    } catch {
      return null;
    }
  }

  function compose(fields) {
    const { title, description, alt } = fields;
    const page = address(fields['page-url']);
    const image = address(fields['image-url']);
    const headline = fields['share-title'] || title;
    const summary = fields['share-description'] || description;
    const tags = [];
    const meta = (key, value) => {
      if (!value) return;
      const attr = key.startsWith('og:') ? 'property' : 'name';
      tags.push(`<meta ${attr}="${key}" content="${escape(value)}">`);
    };
    if (title) tags.push(`<title>${escape(title)}</title>`);
    meta('description', description);
    if (page) tags.push(`<link rel="canonical" href="${escape(page.href)}">`);
    if (headline || summary || image || page) {
      meta('og:type', 'website');
      meta('og:url', page?.href);
      meta('og:title', headline);
      meta('og:description', summary);
      meta('og:image', image?.href);
      meta('og:image:alt', image && alt);
      meta('twitter:card', image ? 'summary_large_image' : 'summary');
      meta('twitter:title', headline);
      meta('twitter:description', summary);
      meta('twitter:image', image?.href);
      meta('twitter:image:alt', image && alt);
    }
    return { page, image, headline, summary, html: tags.join('\n') };
  }

  const byId = (id) => document.getElementById(id);
  const code = byId('code');
  const feedback = byId('feedback');
  const fields = Object.keys(example);
  const read = () => Object.fromEntries(fields.map((key) => [key, byId(key).value]));
  let previous;
  let revision = 0;
  const photo = byId('photo');
  const picture = byId('local-art');
  let objectUrl;

  function removePhoto(message = '') {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = undefined;
    picture.onload = picture.onerror = null;
    picture.removeAttribute('src');
    picture.hidden = byId('remove-photo').hidden = true;
    byId('art-label').textContent = 'Illustration only';
    byId('photo-status').textContent = message;
    photo.value = '';
  }
  byId('choose-photo').addEventListener('click', () => photo.click());
  byId('remove-photo').addEventListener('click', () => {
    removePhoto();
    render();
    byId('choose-photo').focus();
  });
  photo.addEventListener('change', () => {
    const file = photo.files?.[0];
    if (!file) return;
    removePhoto();
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 5242880) {
      removePhoto('Choose a PNG, JPEG or WebP up to 5 MB.');
      render();
      return;
    }
    picture.onerror = () => {
      removePhoto('This image could not be displayed. Try a different file.');
      render();
    };
    picture.onload = () => {
      picture.hidden = false;
      byId('art-label').textContent = 'Local preview';
      byId('photo-status').textContent = picture.naturalWidth + ' × ' + picture.naturalHeight + ' px. Cropped to fit. The file stays on this device.';
      render();
    };
    try {
      objectUrl = URL.createObjectURL(file);
      byId('remove-photo').hidden = false;
      picture.src = objectUrl;
    } catch { picture.onerror(); }
  });

  function count(key, text, guide) {
    const length = Array.from(text).length;
    byId(key + '-count').textContent = `${length} / ${guide}${length > guide ? ' · May clip' : ''}`;
  }

  function render() {
    revision++;
    const draft = read();
    for (const key of fields) draft[key] = draft[key].trim().replace(/\s+/g, ' ');
    const { page, image, headline, summary, html } = compose(draft);
    count('title', draft.title, 60);
    count('description', draft.description, 160);
    for (const [key, url] of [['page', page], ['image', image]]) {
      const invalid = Boolean(draft[key + '-url'] && !url);
      byId(key + '-url').setAttribute('aria-invalid', String(invalid));
      byId(key + '-error').textContent = invalid
        ? 'URL omitted. Use a full HTTP or HTTPS address without login details.' : '';
    }
    byId('search-url').textContent = page ? page.host + page.pathname : 'Page URL';
    byId('search-title').textContent = draft.title || 'Add a page title';
    byId('search-description').textContent = draft.description || 'Your page description will appear here.';
    byId('share-host').textContent = page?.host || 'Website';
    byId('card-title').textContent = headline || 'Add a title for this link';
    byId('card-description').textContent = summary || 'Add a description to introduce the page.';
    byId('alt-field').hidden = !image;
    byId('art').hidden = !image && picture.hidden;
    byId('art-note').textContent = image
      ? 'Only the image URL goes into your tags. Remote images are never fetched.'
      : 'Enter a public image URL to include an image in your tags.';
    const notices = [];
    if ([page, image].some((url) => url?.hostname.endsWith('.example'))) {
      notices.push('Replace or clear example URLs before publishing.');
    }
    if (page?.search || image?.search || page?.hash || image?.hash) {
      notices.push('Tags include the full URLs. Check for private values before sharing.');
    }
    byId('url-note').textContent = notices.join(' ');
    code.value = html;
    byId('copy').disabled = byId('download').disabled = !html;
    feedback.textContent = html ? '' : 'Add a title, description or valid URL to generate tags.';
    const hasDraft = Object.values(draft).some(Boolean);
    byId('reset').textContent = previous ? 'Undo clear' : hasDraft ? 'Start blank' : 'Load example';
  }

  function fill(values) {
    for (const key of fields) byId(key).value = values[key] ?? '';
    render();
  }
  byId('draft').addEventListener('input', () => {
    previous = null;
    render();
  });
  byId('reset').addEventListener('click', () => {
    removePhoto();
    const current = read();
    const restore = previous;
    previous = !restore && Object.values(current).some((value) => value.trim()) ? current : null;
    fill(restore || (previous ? {} : example));
    byId('title').focus();
  });

  function showCode(visible) {
    code.hidden = !visible;
    byId('toggle-code').setAttribute('aria-expanded', String(visible));
    byId('code-label').textContent = visible ? 'Hide HTML' : 'View HTML';
  }
  function manualCopy() {
    showCode(true);
    code.focus();
    code.select?.();
    feedback.textContent = 'Copy the HTML below with your device’s Copy command.';
  }
  byId('toggle-code').addEventListener('click', () => showCode(code.hidden));
  byId('copy').addEventListener('click', async () => {
    if (!code.value) return;
    const requested = revision;
    try {
      await navigator.clipboard.writeText(code.value);
      if (requested === revision) feedback.textContent = 'Tags copied.';
    } catch {
      if (requested === revision) manualCopy();
    }
  });
  byId('download').addEventListener('click', () => {
    if (!code.value) return;
    let url;
    try {
      const link = document.createElement('a');
      if (!('download' in link)) return manualCopy();
      url = URL.createObjectURL(new Blob([code.value], { type: 'text/plain;charset=utf-8' }));
      link.download = 'stacklens-tags.txt';
      link.href = url;
      link.click();
      feedback.textContent = 'Download requested. If blocked, use Copy tags.';
    } catch {
      manualCopy();
    } finally {
      if (url) setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  });

  // The separate, existing Anna workbench is loaded only on explicit request.
  let connected = false;
  const open = byId('open-audits');
  const note = byId('host-note');
  open.addEventListener('click', async () => {
    if (location.protocol === 'file:') {
      note.textContent = 'Open StackLens inside Anna to use the workbench.';
      return;
    }
    open.disabled = true;
    note.textContent = 'Connecting to Anna…';
    try {
      if (!connected) {
        const { connectWorkbench } = await import('./main.js');
        await connectWorkbench();
        connected = true;
      }
      note.textContent = '';
      byId('studio').hidden = true;
      byId('audits').hidden = false;
      byId('back-editor').focus();
    } catch {
      note.textContent = 'Anna is unavailable. You can keep editing locally.';
    } finally {
      open.disabled = false;
    }
  });
  byId('back-editor').addEventListener('click', () => {
    byId('audits').hidden = true;
    byId('studio').hidden = false;
    byId('title').focus();
  });
  fill(example);
})();
