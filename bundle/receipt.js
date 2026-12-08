export const toolNames = {
  detect_tech_stack: 'Tech Stack',
  audit_security_headers: 'Security Headers',
  audit_seo_metadata: 'SEO & Metadata',
  compare_sites: 'Site Comparison',
};

const statusNames = {
  pass: 'Checks passed',
  partial: 'Partial coverage',
  fail: 'Audit findings',
};

function shortHost(rawUrl) {
  try {
    return new URL(rawUrl).hostname;
  } catch {
    return String(rawUrl || 'Website');
  }
}

function gradeKind(grade) {
  if (!grade) return 'info';
  if (grade.startsWith('A')) return 'a';
  if (grade.startsWith('B')) return 'b';
  if (grade.startsWith('C')) return 'c';
  return 'df';
}

export function receiptTitle(receipt) {
  const data = receipt.data ?? {};
  switch (receipt.tool) {
    case 'detect_tech_stack':
      return `${shortHost(data.final_url)} · ${data.total_detected ?? 0} Tech Detected`;
    case 'audit_security_headers':
      return `${shortHost(data.final_url)} · Security ${data.grade ?? 'N/A'} (${data.security_score ?? 0}/100)`;
    case 'audit_seo_metadata':
      return `${shortHost(data.final_url)} · SEO ${data.grade ?? 'N/A'} (${data.seo_score ?? 0}/100)`;
    case 'compare_sites':
      return `${shortHost(data.site_a?.final_url)} vs ${shortHost(data.site_b?.final_url)}`;
    default:
      return toolNames[receipt.tool] || 'StackLens receipt';
  }
}

function md(value) {
  return String(value ?? '').replace(/[\r\n\t]+/g, ' ').replace(/[\\`*{}\[\]()#+.!_|<>~&]/g, '\\$&');
}

function appendTechMarkdown(lines, data) {
  lines.push('## Detected Technology Stack', '');
  lines.push(`- URL: ${md(data.final_url)}`);
  lines.push(`- HTTP Status: ${data.http_status ?? 'n/a'} (${data.redirect_count ?? 0} redirect(s))`);
  if (data.server_header) lines.push(`- Server: ${md(data.server_header)}`);
  if (data.powered_by_header) lines.push(`- X-Powered-By: ${md(data.powered_by_header)}`);
  lines.push(`- Total Detected: ${data.total_detected ?? 0}`, '');
  if ((data.technologies ?? []).length) {
    lines.push('| Technology | Category | Confidence | Evidence |', '| --- | --- | --- | --- |');
    for (const tech of data.technologies) {
      const ev = (tech.evidence ?? []).map((e) => `${e.source}: ${e.detail}`).join('; ');
      lines.push(`| ${[tech.name, tech.category, tech.confidence, ev].map(md).join(' | ')} |`);
    }
    lines.push('');
  }
}

function appendSecurityMarkdown(lines, data) {
  lines.push('## HTTP Security Headers Audit', '');
  lines.push(`- URL: ${md(data.final_url)}`);
  lines.push(`- Grade: ${md(data.grade)} (${data.security_score ?? 0}/100)`);
  lines.push(`- HTTPS Redirect: ${md(data.https_redirect_status)}`, '');
  lines.push('| Header | Status | Score | Value |', '| --- | --- | --- | --- |');
  for (const [header, check] of Object.entries(data.headers_audited ?? {})) {
    lines.push(`| ${[header, check.status, `${check.score}/${check.max_score}`, check.value ?? 'missing'].map(md).join(' | ')} |`);
  }
  lines.push('');
  if ((data.cookies_audited ?? []).length) {
    lines.push('### Cookie Security Flags', '');
    lines.push('| Cookie | Secure | HttpOnly | SameSite |', '| --- | --- | --- | --- |');
    for (const c of data.cookies_audited) {
      lines.push(`| ${[c.name, c.secure ? 'Yes' : 'No', c.http_only ? 'Yes' : 'No', c.same_site ?? 'Missing'].map(md).join(' | ')} |`);
    }
    lines.push('');
  }
  const rem = Object.entries(data.remediation_headers ?? {});
  if (rem.length) {
    lines.push('### Recommended Remediation Headers', '');
    for (const [k, v] of rem) lines.push(`- \`${k}: ${v}\``);
    lines.push('');
  }
}

function appendSeoMarkdown(lines, data) {
  lines.push('## SEO & Metadata Audit', '');
  lines.push(`- URL: ${md(data.final_url)}`);
  lines.push(`- Grade: ${md(data.grade)} (${data.seo_score ?? 0}/100)`);
  lines.push(`- Title (${data.title_length ?? 0} chars): ${md(data.title ?? 'missing')}`);
  lines.push(`- Meta Description (${data.meta_description_length ?? 0} chars): ${md(data.meta_description ?? 'missing')}`);
  lines.push(`- Canonical: ${md(data.canonical_url ?? 'missing')}`);
  lines.push(`- HTML Lang: ${md(data.html_lang ?? 'missing')}`);
  lines.push(`- Robots Meta / Header: ${md(data.meta_robots ?? 'none')} / ${md(data.x_robots_tag ?? 'none')}`);
  lines.push(`- robots.txt: ${data.robots_txt?.present ? `present (${data.robots_txt.sitemaps?.length ?? 0} sitemap(s))` : 'absent/unchecked'}`);
  lines.push(`- OpenGraph Tags: ${Object.keys(data.open_graph ?? {}).length}`);
  lines.push(`- Twitter Card Tags: ${Object.keys(data.twitter_card ?? {}).length}`);
  lines.push(`- JSON-LD Blocks: ${data.json_ld_valid_count ?? 0} valid, ${data.json_ld_invalid_count ?? 0} invalid (types: ${(data.json_ld_types ?? []).join(', ') || 'none'})`);
  lines.push(`- H1 Count: ${data.headings?.h1_count ?? 0}`, '');
}

function appendCompareMarkdown(lines, data) {
  const hostA = shortHost(data.site_a?.final_url);
  const hostB = shortHost(data.site_b?.final_url);
  lines.push(`## Side-by-Side Comparison: ${md(hostA)} vs ${md(hostB)}`, '');
  lines.push(`| Metric | ${md(hostA)} | ${md(hostB)} |`, '| --- | --- | --- |');
  lines.push(`| HTTP Status | ${data.site_a?.http_status ?? 'n/a'} | ${data.site_b?.http_status ?? 'n/a'} |`);
  lines.push(`| Detected Technologies | ${data.site_a?.tech_stack?.total_detected ?? 0} | ${data.site_b?.tech_stack?.total_detected ?? 0} |`);
  lines.push(`| Security Grade | ${md(data.security_diff?.grade_a)} (${data.security_diff?.score_a}/100) | ${md(data.security_diff?.grade_b)} (${data.security_diff?.score_b}/100) |`);
  lines.push(`| SEO Grade | ${md(data.seo_diff?.grade_a)} (${data.seo_diff?.score_a}/100) | ${md(data.seo_diff?.grade_b)} (${data.seo_diff?.score_b}/100) |`);
  lines.push('');
  lines.push(`- Shared Tech: ${md((data.tech_diff?.shared ?? []).join(', ') || 'None')}`);
  lines.push(`- Only in ${md(hostA)}: ${md((data.tech_diff?.only_in_a ?? []).join(', ') || 'None')}`);
  lines.push(`- Only in ${md(hostB)}: ${md((data.tech_diff?.only_in_b ?? []).join(', ') || 'None')}`, '');
}

export function markdownReceipt(receipt) {
  const lines = [
    `# StackLens — ${md(receiptTitle(receipt))}`,
    '',
    `**Outcome:** ${statusNames[receipt.status] ?? receipt.status}`,
    `**Tool:** \`${receipt.tool}\``,
    `**Recorded (UTC):** ${md(receipt.timestamp_utc)}`,
    `**Target SHA-256:** \`${receipt.target_hash}\``,
    `**Receipt SHA-256:** \`${receipt.receipt_sha256}\``,
    '',
    md(receipt.summary),
    '',
  ];

  const data = receipt.data ?? {};
  if (receipt.tool === 'detect_tech_stack') appendTechMarkdown(lines, data);
  if (receipt.tool === 'audit_security_headers') appendSecurityMarkdown(lines, data);
  if (receipt.tool === 'audit_seo_metadata') appendSeoMarkdown(lines, data);
  if (receipt.tool === 'compare_sites') appendCompareMarkdown(lines, data);

  lines.push('## Findings', '');
  if (!receipt.findings.length) {
    lines.push('No audit findings.');
  } else {
    for (const f of receipt.findings) {
      lines.push(`- **${md(f.severity)}** · \`${md(f.id)}\` · ${md(f.locator)} — ${md(f.message)} ${md(f.remediation)}`);
    }
  }
  if (receipt.not_tested.length) {
    lines.push('', '## Coverage notes', '');
    for (const note of receipt.not_tested) {
      lines.push(`- **${md(note.item)}** — ${md(note.reason)}`);
    }
  }
  return lines.join('\n') + '\n';
}

function el(doc, tag, content, className) {
  const node = doc.createElement(tag);
  if (content !== undefined) node.textContent = String(content);
  if (className) node.className = className;
  return node;
}

function badge(doc, text, kind) {
  return el(doc, 'span', text, `badge badge-${kind}`);
}

function terms(doc, items) {
  const dl = el(doc, 'dl', undefined, 'terms');
  for (const [label, value] of items) {
    const div = el(doc, 'div', undefined, 'term');
    div.append(el(doc, 'dt', label), el(doc, 'dd', value));
    dl.append(div);
  }
  return dl;
}

function makeTable(doc, headers, rows) {
  const scroll = el(doc, 'div', undefined, 'table-scroll');
  const table = el(doc, 'table');
  const thead = el(doc, 'thead');
  const hr = el(doc, 'tr');
  for (const col of headers) hr.append(el(doc, 'th', col));
  thead.append(hr);
  const tbody = el(doc, 'tbody');
  for (const cells of rows) {
    const tr = el(doc, 'tr');
    for (const cell of cells) {
      if (cell && typeof cell === 'object' && 'nodeType' in cell) {
        const td = el(doc, 'td');
        td.append(cell);
        tr.append(td);
      } else {
        tr.append(el(doc, 'td', cell));
      }
    }
    tbody.append(tr);
  }
  table.append(thead, tbody);
  scroll.append(table);
  return scroll;
}

function renderTechSection(doc, data) {
  const section = el(doc, 'section', undefined, 'evidence-section');
  section.append(el(doc, 'h3', `Detected technologies (${data.total_detected ?? 0})`));
  section.append(terms(doc, [
    ['Final URL', data.final_url || 'Unavailable'],
    ['HTTP Status', `${data.http_status ?? 'n/a'} (${data.redirect_count ?? 0} redirects)`],
    ['Server Header', data.server_header || 'Not disclosed'],
    ['X-Powered-By', data.powered_by_header || 'Not disclosed'],
    ['Set-Cookie Names', (data.cookie_names ?? []).length ? data.cookie_names.join(', ') : 'None'],
  ]));

  const techs = data.technologies ?? [];
  if (!techs.length) {
    section.append(el(doc, 'p', 'No known technology signatures matched in headers, HTML, scripts, links, or cookie names.'));
    return section;
  }

  for (const tech of techs) {
    const details = el(doc, 'details', undefined, 'card-item');
    const summary = el(doc, 'summary');
    const title = el(doc, 'span', tech.name, 'card-title');
    title.append(el(doc, 'small', tech.category));
    const flags = el(doc, 'span', undefined, 'flags');
    flags.append(badge(doc, tech.confidence, tech.confidence));
    flags.append(badge(doc, `${tech.evidence.length} signal(s)`, 'info'));
    summary.append(title, flags);

    const body = el(doc, 'div', undefined, 'card-body');
    for (const ev of tech.evidence ?? []) {
      body.append(el(doc, 'code', `[${ev.source}] ${ev.detail}`, 'code-block'));
    }
    if (techs.length <= 3) details.open = true;
    details.append(summary, body);
    section.append(details);
  }
  return section;
}

function renderSecuritySection(doc, data) {
  const section = el(doc, 'section', undefined, 'evidence-section');
  const headerRow = el(doc, 'div', undefined, 'panel-header');
  headerRow.append(
    el(doc, 'h3', `Security headers (${data.security_score ?? 0}/100)`),
    badge(doc, `Grade ${data.grade ?? 'N/A'}`, gradeKind(data.grade)),
  );
  section.append(headerRow);
  section.append(terms(doc, [
    ['Final URL', data.final_url || 'Unavailable'],
    ['HTTP Status', String(data.http_status ?? 'n/a')],
    ['HTTPS Redirect', data.https_redirect_status || 'not_tested'],
    ['Cookies Audited', String((data.cookies_audited ?? []).length)],
  ]));

  const headerRows = Object.entries(data.headers_audited ?? {}).map(([name, check]) => [
    el(doc, 'code', name),
    badge(doc, check.status.toUpperCase(), check.status),
    `${check.score}/${check.max_score}`,
    check.value ?? 'Missing',
  ]);
  section.append(makeTable(doc, ['Header', 'Status', 'Score', 'Observed Value'], headerRows));

  if ((data.cookies_audited ?? []).length) {
    section.append(el(doc, 'h4', 'Cookie security flags (values stripped)'));
    const cookieRows = data.cookies_audited.map((c) => [
      el(doc, 'code', c.name),
      badge(doc, c.secure ? 'Secure' : 'Missing', c.secure ? 'pass' : 'fail'),
      badge(doc, c.http_only ? 'HttpOnly' : 'Missing', c.http_only ? 'pass' : 'weak'),
      c.same_site || 'Missing',
    ]);
    section.append(makeTable(doc, ['Cookie Name', 'Secure', 'HttpOnly', 'SameSite'], cookieRows));
  }

  const remediationEntries = Object.entries(data.remediation_headers ?? {});
  if (remediationEntries.length) {
    section.append(el(doc, 'h4', 'Recommended remediation headers'));
    const snippet = remediationEntries.map(([k, v]) => `${k}: ${v}`).join('\n');
    section.append(el(doc, 'code', snippet, 'code-block'));
  }
  if ((data.headers_to_remove ?? []).length) {
    section.append(el(doc, 'p', `Recommended headers to strip: ${data.headers_to_remove.join(', ')}`));
  }
  return section;
}

function renderSeoSection(doc, data) {
  const section = el(doc, 'section', undefined, 'evidence-section');
  const headerRow = el(doc, 'div', undefined, 'panel-header');
  headerRow.append(
    el(doc, 'h3', `SEO & metadata (${data.seo_score ?? 0}/100)`),
    badge(doc, `Grade ${data.grade ?? 'N/A'}`, gradeKind(data.grade)),
  );
  section.append(headerRow);
  section.append(terms(doc, [
    ['Title', data.title ? `${data.title} (${data.title_length} chars)` : 'Missing'],
    ['Description', data.meta_description ? `${data.meta_description.slice(0, 120)} (${data.meta_description_length} chars)` : 'Missing'],
    ['Canonical', data.canonical_url || 'Missing'],
    ['HTML Lang', data.html_lang || 'Missing'],
    ['Viewport', data.viewport_present ? 'Present' : 'Missing'],
    ['Robots Posture', data.noindex_detected ? 'NOINDEX detected' : (data.meta_robots || data.x_robots_tag || 'Indexable')],
    ['robots.txt', data.robots_txt?.present ? `Present (${data.robots_txt.sitemaps?.length ?? 0} sitemap(s))` : (data.robots_txt?.checked ? 'Not found' : 'Not checked')],
    ['H1 Headings', `${data.headings?.h1_count ?? 0}${data.headings?.hierarchy_skips?.length ? ` · Skips: ${data.headings.hierarchy_skips.join(', ')}` : ''}`],
    ['JSON-LD', `${data.json_ld_valid_count ?? 0} valid (${(data.json_ld_types ?? []).join(', ') || 'none'})`],
    ['Hreflang Tags', String((data.hreflang_tags ?? []).length)],
  ]));

  const ogEntries = Object.entries(data.open_graph ?? {});
  if (ogEntries.length) {
    section.append(el(doc, 'h4', 'OpenGraph tags'));
    section.append(makeTable(doc, ['Property', 'Content'], ogEntries.map(([k, v]) => [el(doc, 'code', k), v])));
  }

  const twEntries = Object.entries(data.twitter_card ?? {});
  if (twEntries.length) {
    section.append(el(doc, 'h4', 'Twitter Card tags'));
    section.append(makeTable(doc, ['Tag', 'Content'], twEntries.map(([k, v]) => [el(doc, 'code', k), v])));
  }
  return section;
}

function renderCompareSection(doc, data) {
  const section = el(doc, 'section', undefined, 'evidence-section');
  const hostA = shortHost(data.site_a?.final_url);
  const hostB = shortHost(data.site_b?.final_url);
  section.append(el(doc, 'h3', `Comparison: ${hostA} vs ${hostB}`));

  section.append(makeTable(doc, ['Metric', hostA, hostB], [
    ['HTTP Status', String(data.site_a?.http_status ?? 'n/a'), String(data.site_b?.http_status ?? 'n/a')],
    ['Detected Tech', String(data.site_a?.tech_stack?.total_detected ?? 0), String(data.site_b?.tech_stack?.total_detected ?? 0)],
    [
      'Security Grade',
      badge(doc, `${data.security_diff?.grade_a} (${data.security_diff?.score_a}/100)`, gradeKind(data.security_diff?.grade_a)),
      badge(doc, `${data.security_diff?.grade_b} (${data.security_diff?.score_b}/100)`, gradeKind(data.security_diff?.grade_b)),
    ],
    [
      'SEO Grade',
      badge(doc, `${data.seo_diff?.grade_a} (${data.seo_diff?.score_a}/100)`, gradeKind(data.seo_diff?.grade_a)),
      badge(doc, `${data.seo_diff?.grade_b} (${data.seo_diff?.score_b}/100)`, gradeKind(data.seo_diff?.grade_b)),
    ],
    ['JSON-LD Blocks', String(data.site_a?.seo?.json_ld_valid_count ?? 0), String(data.site_b?.seo?.json_ld_valid_count ?? 0)],
    ['OpenGraph Tags', String(Object.keys(data.site_a?.seo?.open_graph ?? {}).length), String(Object.keys(data.site_b?.seo?.open_graph ?? {}).length)],
  ]));

  section.append(terms(doc, [
    ['Shared Tech', (data.tech_diff?.shared ?? []).join(', ') || 'None'],
    [`Only in ${hostA}`, (data.tech_diff?.only_in_a ?? []).join(', ') || 'None'],
    [`Only in ${hostB}`, (data.tech_diff?.only_in_b ?? []).join(', ') || 'None'],
  ]));

  if ((data.security_diff?.header_comparison ?? []).length) {
    section.append(el(doc, 'h4', 'Security header posture diff'));
    const hRows = data.security_diff.header_comparison.map((row) => [
      el(doc, 'code', row.header),
      badge(doc, row.status_a.toUpperCase(), row.status_a),
      badge(doc, row.status_b.toUpperCase(), row.status_b),
    ]);
    section.append(makeTable(doc, ['Header', hostA, hostB], hRows));
  }
  return section;
}

function renderExport(doc, receipt) {
  const content = el(doc, 'div', undefined, 'export');
  const actions = el(doc, 'div', undefined, 'actions');
  const preview = el(doc, 'textarea', undefined, 'editor export-preview');
  preview.readOnly = true;
  preview.rows = 8;
  preview.hidden = true;

  for (const [label, ext, mime, serialize] of [
    ['Export Receipt (.json)', 'json', 'application/json', (item) => JSON.stringify(item, null, 2) + '\n'],
    ['Export Report (.md)', 'md', 'text/markdown', markdownReceipt],
  ]) {
    const button = el(doc, 'button', label, 'quiet');
    button.type = 'button';
    button.addEventListener('click', () => {
      const text = serialize(receipt);
      preview.value = text;
      preview.setAttribute('aria-label', `${label} preview`);
      preview.hidden = false;
      if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' && typeof Blob !== 'undefined') {
        const url = URL.createObjectURL(new Blob([text], { type: `${mime};charset=utf-8` }));
        const link = el(doc, 'a');
        link.href = url;
        link.download = `stacklens-${receipt.receipt_sha256.slice(0, 12)}.${ext}`;
        content.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      preview.focus?.();
      preview.select?.();
    });
    actions.append(button);
  }
  content.append(actions, preview);
  return content;
}

export function renderReceipt(root, receipt) {
  const doc = root.ownerDocument;
  const head = el(doc, 'div', undefined, 'panel-header');
  head.append(el(doc, 'h2', 'StackLens receipt'));

  if (!receipt) {
    const empty = el(doc, 'div', undefined, 'empty');
    const emptyText = {
      'result-stack': 'Click Sample Site Audit or enter any public HTTPS URL to inspect frameworks, CMS platforms, CDNs, analytics tags, and hosting signals.',
      'result-security': 'Enter any public HTTPS URL to grade HSTS, CSP, clickjacking, cookie security flags, and HTTPS redirects with concrete remediation snippets.',
      'result-seo': 'Enter any public HTTPS URL to inspect title, description, canonical link, robots.txt, OpenGraph, Twitter Cards, JSON-LD, and headings.',
      'result-compare': 'Enter two public HTTPS URLs to benchmark their tech stack, security header grade, and SEO posture side-by-side.',
      'result-history': 'Select a saved StackLens receipt to inspect its evidence or export it as JSON or Markdown.',
    };
    empty.append(
      el(doc, 'span', 'No audit receipt yet', 'empty-heading'),
      el(doc, 'p', emptyText[root.id] || 'Run an audit to generate a deterministic SHA-256 receipt.'),
    );
    root.replaceChildren(head, empty);
    return;
  }

  head.append(badge(doc, statusNames[receipt.status] ?? receipt.status, receipt.status));
  const overview = el(doc, 'div', undefined, 'overview');
  overview.append(el(doc, 'h3', receiptTitle(receipt)), el(doc, 'p', receipt.summary));

  const sections = [];
  const data = receipt.data ?? {};
  if (receipt.tool === 'detect_tech_stack') sections.push(renderTechSection(doc, data));
  if (receipt.tool === 'audit_security_headers') sections.push(renderSecuritySection(doc, data));
  if (receipt.tool === 'audit_seo_metadata') sections.push(renderSeoSection(doc, data));
  if (receipt.tool === 'compare_sites') sections.push(renderCompareSection(doc, data));

  for (const [label, items, titleOf, detailOf] of [
    ['Findings', receipt.findings, (item) => `${item.severity.toUpperCase()} · ${item.id} · ${item.locator}`, (item) => `${item.message} ${item.remediation}`],
    ['Coverage notes', receipt.not_tested, (item) => item.item, (item) => item.reason],
  ]) {
    if (!items.length) continue;
    const group = el(doc, 'details', undefined, 'evidence-section ledger-notes');
    group.open = label === 'Findings';
    group.append(el(doc, 'summary', `${label} (${items.length})`));
    const ul = el(doc, 'ul');
    for (const item of items) {
      const li = el(doc, 'li');
      li.append(el(doc, 'strong', titleOf(item)), el(doc, 'p', detailOf(item)));
      ul.append(li);
    }
    group.append(ul);
    sections.push(group);
  }

  const proof = el(doc, 'div', undefined, 'proof');
  proof.append(
    el(doc, 'h3', 'Deterministic Receipt SHA-256'),
    el(doc, 'code', receipt.receipt_sha256),
    el(doc, 'time', `Recorded ${receipt.timestamp_utc}`),
    renderExport(doc, receipt),
  );
  root.replaceChildren(head, overview, ...sections, proof);
}
