import { normalizeHeadersMap, parseDocumentSignals } from '../html.ts';
import { buildReceipt } from '../receipt.ts';
import { redactUrlForReceipt, safeFetch, validatePublicUrl } from '../ssrf.ts';
import { validateAuditSeoMetadataInput } from '../validation.ts';
import { computeSecurityGrade, type SecurityGrade } from './auditSecurityHeaders.ts';
import {
  FetchLimitError,
  OperationalFetchError,
  SsrfBlockedError,
  type AuditSeoMetadataInput,
  type NotTestedItem,
  type StackLensFinding,
  type StackLensReceiptV1,
  type ToolExecutionOptions,
} from '../types.ts';

export interface RobotsTxtSummary {
  checked: boolean;
  present: boolean;
  status_code: number | null;
  sitemaps: string[];
  blocks_all_crawlers: boolean;
}

export interface HreflangLink {
  hreflang: string;
  href: string;
}

export interface AuditSeoMetadataData extends Record<string, unknown> {
  final_url: string;
  http_status: number;
  seo_score: number;
  grade: SecurityGrade;
  title: string | null;
  title_length: number;
  meta_description: string | null;
  meta_description_length: number;
  canonical_url: string | null;
  meta_robots: string | null;
  x_robots_tag: string | null;
  noindex_detected: boolean;
  viewport_present: boolean;
  html_lang: string | null;
  hreflang_tags: HreflangLink[];
  open_graph: Record<string, string>;
  twitter_card: Record<string, string>;
  json_ld_count: number;
  json_ld_valid_count: number;
  json_ld_invalid_count: number;
  json_ld_types: string[];
  headings: {
    h1_count: number;
    h1_texts: string[];
    counts: Record<string, number>;
    hierarchy_skips: string[];
  };
  robots_txt: RobotsTxtSummary;
}

export interface SeoSnapshot {
  finalUrl: string;
  statusCode: number;
  headers: Headers;
  html: string;
  robotsTxt: {
    checked: boolean;
    body: string | null;
    status: number | null;
    failedReason?: string;
  };
}

export interface SeoAnalysis {
  data: AuditSeoMetadataData;
  findings: StackLensFinding[];
  notTested: NotTestedItem[];
  target: Record<string, unknown>;
  summary: string;
}

function rethrowAsOperationalError(error: unknown, context: string): never {
  if (error instanceof SsrfBlockedError || error instanceof OperationalFetchError) throw error;
  if (error instanceof FetchLimitError) {
    if (error.code === 'FETCH_TIMEOUT') {
      throw new OperationalFetchError(`${context}: ${error.message}`, 504);
    }
    throw error;
  }
  const message = error instanceof Error ? error.message : String(error);
  throw new OperationalFetchError(`${context}: ${message}`, 502);
}

function collectJsonLdTypes(value: unknown, out: Set<string>): void {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) collectJsonLdTypes(item, out);
    return;
  }
  const obj = value as Record<string, unknown>;
  const typeVal = obj['@type'];
  if (typeof typeVal === 'string' && typeVal.trim()) {
    out.add(typeVal.trim());
  } else if (Array.isArray(typeVal)) {
    for (const entry of typeVal) {
      if (typeof entry === 'string' && entry.trim()) out.add(entry.trim());
    }
  }
  if (Array.isArray(obj['@graph'])) {
    for (const item of obj['@graph']) collectJsonLdTypes(item, out);
  }
}

function parseRobotsTxtForSeo(body: string): { sitemaps: string[]; blocksAll: boolean } {
  const sitemaps = new Set<string>();
  let inWildcardGroup = false;
  let seenRule = false;
  let hasRootDisallow = false;
  let hasRootAllow = false;

  for (const rawLine of body.split(/\r?\n/)) {
    const clean = rawLine.replace(/#.*$/, '').trim();
    if (!clean) continue;
    const colon = clean.indexOf(':');
    if (colon === -1) continue;
    const directive = clean.slice(0, colon).trim().toLowerCase();
    const value = clean.slice(colon + 1).trim();

    if (directive === 'sitemap' && value) {
      sitemaps.add(redactUrlForReceipt(value));
      continue;
    }
    if (directive === 'user-agent') {
      if (seenRule) {
        inWildcardGroup = value === '*';
        seenRule = false;
      } else if (value === '*') {
        inWildcardGroup = true;
      }
      continue;
    }
    if (directive === 'disallow' || directive === 'allow') {
      seenRule = true;
      if (inWildcardGroup) {
        if (directive === 'disallow' && (value === '/' || value === '/*')) hasRootDisallow = true;
        if (directive === 'allow' && (value === '/' || value === '/*')) hasRootAllow = true;
      }
    }
  }

  return {
    sitemaps: [...sitemaps].sort(),
    blocksAll: hasRootDisallow && !hasRootAllow,
  };
}

export async function fetchRobotsTxt(
  finalUrl: string,
  enabled: boolean,
  options: ToolExecutionOptions,
): Promise<SeoSnapshot['robotsTxt']> {
  if (!enabled) {
    return { checked: false, body: null, status: null };
  }
  const robotsUrl = `${new URL(finalUrl).origin}/robots.txt`;
  try {
    const res = await safeFetch(robotsUrl, {
      fetchImpl: options.fetchImpl,
      resolveHostIps: options.resolveHostIps,
      headers: {
        Accept: 'text/plain;q=0.9,*/*;q=0.8',
        'User-Agent': 'StackLens-Anna/1.0 (+https://anna.partners)',
      },
      maxBytes: 262_144,
      timeoutMs: 6_000,
      maxRedirects: 3,
    });
    if (res.status >= 200 && res.status < 300) {
      const sample = res.bodyText.trim().slice(0, 200).toLowerCase();
      const looksHtml = sample.startsWith('<!doctype html') || sample.startsWith('<html');
      return { checked: true, body: looksHtml ? null : res.bodyText, status: res.status };
    }
    return { checked: true, body: null, status: res.status };
  } catch (error) {
    if (error instanceof SsrfBlockedError) throw error;
    return {
      checked: true,
      body: null,
      status: null,
      failedReason: error instanceof Error ? error.message : String(error),
    };
  }
}

export function analyzeSeoMetadataSnapshot(snapshot: SeoSnapshot): SeoAnalysis {
  const safeUrl = redactUrlForReceipt(snapshot.finalUrl);
  const headersMap = normalizeHeadersMap(snapshot.headers);
  const doc = parseDocumentSignals(snapshot.html);
  const findings: StackLensFinding[] = [];
  const notTested: NotTestedItem[] = [];

  // Meta tag extraction
  let metaDescription: string | null = null;
  let metaRobots: string | null = null;
  let viewportPresent = false;
  const openGraph: Record<string, string> = {};
  const twitterCard: Record<string, string> = {};

  for (const meta of doc.metaTags) {
    const nameAttr = (meta.attrs['name']?.[0] ?? '').trim().toLowerCase();
    const propAttr = (meta.attrs['property']?.[0] ?? '').trim().toLowerCase();
    const content = (meta.attrs['content']?.[0] ?? '').trim();

    if (nameAttr === 'description' && content && metaDescription === null) {
      metaDescription = content;
    } else if (nameAttr === 'robots' && content && metaRobots === null) {
      metaRobots = content;
    } else if (nameAttr === 'viewport' && content) {
      viewportPresent = true;
    }

    if (propAttr.startsWith('og:') && content && !openGraph[propAttr]) {
      openGraph[propAttr] = propAttr === 'og:url' || propAttr === 'og:image'
        ? redactUrlForReceipt(content)
        : content;
    }
    const twKey = nameAttr.startsWith('twitter:') ? nameAttr : propAttr.startsWith('twitter:') ? propAttr : '';
    if (twKey && content && !twitterCard[twKey]) {
      twitterCard[twKey] = twKey === 'twitter:image' ? redactUrlForReceipt(content) : content;
    }
  }

  // Canonical & hreflang extraction
  let canonicalUrl: string | null = null;
  const hreflangTags: HreflangLink[] = [];
  for (const link of doc.linkTags) {
    const rels = (link.attrs['rel']?.[0] ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    const href = link.attrs['href']?.[0]?.trim();
    if (!href) continue;
    if (rels.includes('canonical') && canonicalUrl === null) {
      canonicalUrl = redactUrlForReceipt(href);
    }
    if (rels.includes('alternate') && link.attrs['hreflang']?.[0]?.trim()) {
      hreflangTags.push({
        hreflang: link.attrs['hreflang'][0].trim(),
        href: redactUrlForReceipt(href),
      });
    }
  }

  // JSON-LD structured data
  let jsonLdCount = 0;
  let jsonLdValidCount = 0;
  let jsonLdInvalidCount = 0;
  const jsonLdTypesSet = new Set<string>();
  for (const script of doc.scripts) {
    const typeVal = (script.type ?? '').split(';')[0]?.trim().toLowerCase();
    if (typeVal !== 'application/ld+json') continue;
    jsonLdCount++;
    const raw = script.inlineContent.trim();
    if (!raw) {
      jsonLdInvalidCount++;
      continue;
    }
    try {
      const parsed = JSON.parse(raw);
      jsonLdValidCount++;
      collectJsonLdTypes(parsed, jsonLdTypesSet);
    } catch {
      jsonLdInvalidCount++;
    }
  }
  const jsonLdTypes = [...jsonLdTypesSet].sort();

  // Headings
  const headingCounts: Record<string, number> = { h1: 0, h2: 0, h3: 0, h4: 0, h5: 0, h6: 0 };
  const h1Texts: string[] = [];
  const hierarchySkips: string[] = [];
  let prevLevel = 0;
  for (const h of doc.headings) {
    const key = `h${h.level}`;
    headingCounts[key] = (headingCounts[key] ?? 0) + 1;
    if (h.level === 1 && h.text) h1Texts.push(h.text.slice(0, 120));
    if (prevLevel > 0 && h.level > prevLevel + 1) {
      const skip = `h${prevLevel}->h${h.level}`;
      if (!hierarchySkips.includes(skip)) hierarchySkips.push(skip);
    }
    prevLevel = h.level;
  }

  const xRobotsTag = headersMap.get('x-robots-tag') ?? null;
  const combinedRobots = `${metaRobots ?? ''} ${xRobotsTag ?? ''}`.toLowerCase();
  const noindexDetected = /\bnoindex\b/.test(combinedRobots);

  // Robots.txt analysis
  let robotsSummary: RobotsTxtSummary;
  if (!snapshot.robotsTxt.checked) {
    robotsSummary = { checked: false, present: false, status_code: null, sitemaps: [], blocks_all_crawlers: false };
    notTested.push({
      item: 'robots.txt crawl directives',
      reason: 'Disabled via check_robots_txt: false.',
    });
  } else if (snapshot.robotsTxt.failedReason) {
    robotsSummary = { checked: true, present: false, status_code: null, sitemaps: [], blocks_all_crawlers: false };
    notTested.push({
      item: 'robots.txt crawl directives',
      reason: `Fetch failed: ${snapshot.robotsTxt.failedReason}`,
    });
  } else if (snapshot.robotsTxt.body !== null) {
    const parsed = parseRobotsTxtForSeo(snapshot.robotsTxt.body);
    robotsSummary = {
      checked: true,
      present: true,
      status_code: snapshot.robotsTxt.status,
      sitemaps: parsed.sitemaps,
      blocks_all_crawlers: parsed.blocksAll,
    };
  } else {
    robotsSummary = {
      checked: true,
      present: false,
      status_code: snapshot.robotsTxt.status,
      sitemaps: [],
      blocks_all_crawlers: false,
    };
  }

  // Scoring (100 points total)
  let score = 0;
  const titleLen = doc.title?.length ?? 0;

  // 1. Title (16 pts)
  if (!doc.title || titleLen === 0) {
    findings.push({
      id: 'SEO_MISSING_TITLE',
      severity: 'error',
      locator: `${safeUrl}#head:title`,
      message: 'Page is missing a <title> element.',
      remediation: 'Add a unique, descriptive <title> between 10 and 65 characters.',
    });
  } else if (titleLen < 10 || titleLen > 70) {
    score += 10;
    findings.push({
      id: 'SEO_TITLE_LENGTH',
      severity: 'warning',
      locator: `${safeUrl}#head:title`,
      message: `Title length is ${titleLen} characters (recommended: 10–65 characters).`,
      remediation: 'Keep the <title> concise and descriptive so search engines do not truncate it.',
    });
  } else {
    score += 16;
  }

  // 2. Meta description (14 pts)
  const descLen = metaDescription?.length ?? 0;
  if (!metaDescription) {
    findings.push({
      id: 'SEO_MISSING_DESCRIPTION',
      severity: 'error',
      locator: `${safeUrl}#meta:description`,
      message: 'Page is missing a <meta name="description"> tag.',
      remediation: 'Add a compelling <meta name="description"> summarizing the page in 50–160 characters.',
    });
  } else if (descLen < 50 || descLen > 165) {
    score += 9;
    findings.push({
      id: 'SEO_DESCRIPTION_LENGTH',
      severity: 'warning',
      locator: `${safeUrl}#meta:description`,
      message: `Meta description is ${descLen} characters (recommended: 50–160 characters).`,
      remediation: 'Tune the meta description to 50–160 characters for clean search snippets.',
    });
  } else {
    score += 14;
  }

  // 3. Canonical URL (12 pts)
  if (!canonicalUrl) {
    findings.push({
      id: 'SEO_MISSING_CANONICAL',
      severity: 'warning',
      locator: `${safeUrl}#link:canonical`,
      message: 'Page omits a <link rel="canonical"> tag.',
      remediation: 'Publish an absolute HTTPS <link rel="canonical"> pointing to the preferred URL.',
    });
  } else {
    let validAbsolute = false;
    try {
      const parsed = new URL(canonicalUrl);
      validAbsolute = parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      validAbsolute = false;
    }
    if (!validAbsolute) {
      score += 5;
      findings.push({
        id: 'SEO_RELATIVE_OR_INVALID_CANONICAL',
        severity: 'warning',
        locator: `${safeUrl}#link:canonical`,
        message: `Canonical link '${canonicalUrl}' is relative or malformed.`,
        remediation: 'Use a fully qualified absolute URL in <link rel="canonical">.',
      });
    } else {
      score += 12;
    }
  }

  // 4. Indexing & robots posture (12 pts)
  if (noindexDetected || robotsSummary.blocks_all_crawlers) {
    findings.push({
      id: noindexDetected ? 'SEO_NOINDEX_DIRECTIVE' : 'SEO_ROBOTS_BLOCKS_ALL',
      severity: 'error',
      locator: noindexDetected ? `${safeUrl}#robots` : `${new URL(safeUrl).origin}/robots.txt`,
      message: noindexDetected
        ? `Page declares a noindex directive (${metaRobots || xRobotsTag}).`
        : 'robots.txt disallows all crawlers (User-agent: * / Disallow: /).',
      remediation: 'Remove noindex or root Disallow rules if this page should be indexed by search engines.',
    });
  } else {
    score += 8;
    if (!robotsSummary.checked || robotsSummary.present) {
      score += 4;
    } else {
      findings.push({
        id: 'SEO_MISSING_ROBOTS_TXT',
        severity: 'info',
        locator: `${new URL(safeUrl).origin}/robots.txt`,
        message: 'No valid robots.txt found at the site root.',
        remediation: 'Publish a /robots.txt file referencing your XML sitemap.',
      });
    }
  }

  // 5. OpenGraph & Twitter Cards (14 pts)
  const ogCorePresent = ['og:title', 'og:description', 'og:image'].filter((k) => Boolean(openGraph[k]));
  const twCorePresent = ['twitter:card', 'twitter:title'].filter((k) => Boolean(twitterCard[k]));
  if (ogCorePresent.length === 3) {
    score += 10;
  } else if (ogCorePresent.length > 0) {
    score += 5;
    findings.push({
      id: 'SEO_INCOMPLETE_OPEN_GRAPH',
      severity: 'warning',
      locator: `${safeUrl}#meta:og`,
      message: `OpenGraph tags are incomplete (present: ${ogCorePresent.join(', ')}).`,
      remediation: 'Include og:title, og:description, og:image, and og:url for rich social previews.',
    });
  } else {
    findings.push({
      id: 'SEO_MISSING_OPEN_GRAPH',
      severity: 'warning',
      locator: `${safeUrl}#meta:og`,
      message: 'Page has no core OpenGraph metadata (og:title, og:description, og:image).',
      remediation: 'Add OpenGraph meta tags so shared links render cards properly.',
    });
  }

  if (twCorePresent.length >= 1) {
    score += 4;
  } else {
    findings.push({
      id: 'SEO_MISSING_TWITTER_CARD',
      severity: 'info',
      locator: `${safeUrl}#meta:twitter`,
      message: 'Missing Twitter Card metadata (twitter:card).',
      remediation: 'Add <meta name="twitter:card" content="summary_large_image"> and matching title/description tags.',
    });
  }

  // 6. Structured data JSON-LD (12 pts)
  if (jsonLdInvalidCount > 0) {
    score += jsonLdValidCount > 0 ? 6 : 0;
    findings.push({
      id: 'SEO_INVALID_JSON_LD',
      severity: 'error',
      locator: `${safeUrl}#script:ld+json`,
      message: `Found ${jsonLdInvalidCount} malformed JSON-LD <script type="application/ld+json"> block(s).`,
      remediation: 'Fix JSON syntax errors in your Schema.org JSON-LD blocks and validate them.',
    });
  } else if (jsonLdValidCount > 0) {
    score += 12;
  } else {
    findings.push({
      id: 'SEO_MISSING_JSON_LD',
      severity: 'info',
      locator: `${safeUrl}#script:ld+json`,
      message: 'No JSON-LD structured data blocks detected.',
      remediation: 'Add Schema.org JSON-LD (e.g. Organization, WebSite, Article, SoftwareApplication) to enhance search rich results.',
    });
  }

  // 7. Heading structure (10 pts)
  const h1Count = headingCounts['h1'] ?? 0;
  if (h1Count === 1 && hierarchySkips.length === 0) {
    score += 10;
  } else {
    if (h1Count === 0) {
      findings.push({
        id: 'SEO_MISSING_H1',
        severity: 'warning',
        locator: `${safeUrl}#headings`,
        message: 'Page does not contain an <h1> heading.',
        remediation: 'Include a single clear <h1> describing the primary topic of the page.',
      });
    } else if (h1Count > 1) {
      score += 6;
      findings.push({
        id: 'SEO_MULTIPLE_H1',
        severity: 'info',
        locator: `${safeUrl}#headings`,
        message: `Page contains ${h1Count} <h1> headings.`,
        remediation: 'Prefer a single primary <h1> per page for unambiguous document hierarchy.',
      });
    } else {
      score += 7;
    }

    if (hierarchySkips.length > 0) {
      findings.push({
        id: 'SEO_HEADING_HIERARCHY_SKIP',
        severity: 'info',
        locator: `${safeUrl}#headings`,
        message: `Heading levels skip intermediate ranks (${hierarchySkips.join(', ')}).`,
        remediation: 'Use sequential heading ranks (h1 -> h2 -> h3) without skipping levels.',
      });
    }
  }

  // 8. Language & viewport hygiene (10 pts)
  if (doc.htmlLang) {
    score += 5;
  } else {
    findings.push({
      id: 'SEO_MISSING_HTML_LANG',
      severity: 'warning',
      locator: `${safeUrl}#html:lang`,
      message: 'Root <html> tag is missing a lang attribute.',
      remediation: 'Set <html lang="en"> (or the appropriate BCP 47 language code).',
    });
  }

  if (viewportPresent) {
    score += 5;
  } else {
    findings.push({
      id: 'SEO_MISSING_VIEWPORT',
      severity: 'warning',
      locator: `${safeUrl}#meta:viewport`,
      message: 'Missing <meta name="viewport"> tag for mobile indexing.',
      remediation: 'Add <meta name="viewport" content="width=device-width, initial-scale=1">.',
    });
  }

  const seoScore = Math.max(0, Math.min(100, score));
  const grade = computeSecurityGrade(seoScore);

  notTested.push(
    {
      item: 'JavaScript-injected client-side meta tags and Core Web Vitals telemetry',
      reason: 'Static HTML inspection does not execute client-side scripts or measure field rendering latency.',
    },
    {
      item: 'External backlink authority and search index coverage',
      reason: 'Zero-API-key audits inspect only directly served HTTP responses and page markup.',
    },
  );

  const data: AuditSeoMetadataData = {
    final_url: safeUrl,
    http_status: snapshot.statusCode,
    seo_score: seoScore,
    grade,
    title: doc.title,
    title_length: titleLen,
    meta_description: metaDescription,
    meta_description_length: descLen,
    canonical_url: canonicalUrl,
    meta_robots: metaRobots,
    x_robots_tag: xRobotsTag,
    noindex_detected: noindexDetected,
    viewport_present: viewportPresent,
    html_lang: doc.htmlLang,
    hreflang_tags: hreflangTags,
    open_graph: openGraph,
    twitter_card: twitterCard,
    json_ld_count: jsonLdCount,
    json_ld_valid_count: jsonLdValidCount,
    json_ld_invalid_count: jsonLdInvalidCount,
    json_ld_types: jsonLdTypes,
    headings: {
      h1_count: h1Count,
      h1_texts: h1Texts,
      counts: headingCounts,
      hierarchy_skips: hierarchySkips,
    },
    robots_txt: robotsSummary,
  };

  const summary = `SEO & metadata audit for '${safeUrl}' earned grade ${grade} (${seoScore}/100, ${jsonLdValidCount} valid JSON-LD block(s), ${Object.keys(openGraph).length} OG tag(s)).`;

  return {
    data,
    findings,
    notTested,
    target: {
      url: safeUrl,
      status_code: snapshot.statusCode,
      x_robots_tag: xRobotsTag,
      robots_txt: robotsSummary,
      html: snapshot.html,
    },
    summary,
  };
}

export async function auditSeoMetadata(
  input: AuditSeoMetadataInput,
  options: ToolExecutionOptions = {},
): Promise<StackLensReceiptV1<AuditSeoMetadataData>> {
  validateAuditSeoMetadataInput(input);
  validatePublicUrl(input.url);

  let fetched;
  try {
    fetched = await safeFetch(input.url, {
      fetchImpl: options.fetchImpl,
      resolveHostIps: options.resolveHostIps,
      headers: {
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
        'User-Agent': 'StackLens-Anna/1.0 (+https://anna.partners)',
      },
      maxBytes: 2_097_152,
      timeoutMs: 12_000,
      maxRedirects: 5,
    });
  } catch (error) {
    rethrowAsOperationalError(error, `Failed to fetch '${redactUrlForReceipt(input.url)}'`);
  }

  if (fetched.status >= 500) {
    throw new OperationalFetchError(
      `Upstream server error HTTP ${fetched.status} fetching '${redactUrlForReceipt(input.url)}'`,
      502,
    );
  }

  const robotsTxt = await fetchRobotsTxt(fetched.url, input.check_robots_txt !== false, options);

  const analysis = analyzeSeoMetadataSnapshot({
    finalUrl: fetched.url,
    statusCode: fetched.status,
    headers: fetched.headers,
    html: fetched.bodyText,
    robotsTxt,
  });

  return buildReceipt({
    tool: 'audit_seo_metadata',
    target: analysis.target,
    summary: analysis.summary,
    data: analysis.data,
    findings: analysis.findings,
    notTested: analysis.notTested,
    timestampUtc: input.timestamp_utc,
  });
}
