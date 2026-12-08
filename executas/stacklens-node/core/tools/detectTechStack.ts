import { TECH_SIGNATURES, type TechCategory } from '../data/techSignatures.ts';
import {
  extractCookieNamesOnly,
  extractSetCookieHeaders,
  normalizeHeadersMap,
  parseDocumentSignals,
} from '../html.ts';
import { buildReceipt } from '../receipt.ts';
import { redactUrlForReceipt, safeFetch, validatePublicUrl } from '../ssrf.ts';
import { validateDetectTechStackInput } from '../validation.ts';
import {
  FetchLimitError,
  OperationalFetchError,
  SsrfBlockedError,
  type DetectTechStackInput,
  type NotTestedItem,
  type StackLensFinding,
  type StackLensReceiptV1,
  type ToolExecutionOptions,
} from '../types.ts';

export interface TechEvidenceItem {
  source: 'header' | 'meta' | 'script' | 'link' | 'html' | 'cookie';
  detail: string;
}

export interface DetectedTechnology {
  slug: string;
  name: string;
  category: TechCategory;
  confidence: 'high' | 'medium';
  evidence: TechEvidenceItem[];
}

export interface DetectTechStackData extends Record<string, unknown> {
  final_url: string;
  http_status: number;
  redirect_count: number;
  server_header: string | null;
  powered_by_header: string | null;
  total_detected: number;
  technologies: DetectedTechnology[];
  categories: Record<string, string[]>;
  cookie_names: string[];
}

export interface TechStackSnapshot {
  finalUrl: string;
  statusCode: number;
  redirectCount: number;
  headers: Headers;
  html: string;
}

export interface TechStackAnalysis {
  data: DetectTechStackData;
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

function truncateDetail(value: string, maxLen = 140): string {
  const clean = value.replace(/\s+/g, ' ').trim();
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 3)}...` : clean;
}

export function analyzeTechStackSnapshot(snapshot: TechStackSnapshot): TechStackAnalysis {
  const safeUrl = redactUrlForReceipt(snapshot.finalUrl);
  const headersMap = normalizeHeadersMap(snapshot.headers);
  const cookieNames = extractCookieNamesOnly(extractSetCookieHeaders(snapshot.headers));
  const doc = parseDocumentSignals(snapshot.html);

  const scriptSrcs = doc.scripts
    .map((s) => s.src?.trim())
    .filter((s): s is string => Boolean(s));
  const linkHrefs = doc.linkTags
    .map((l) => l.attrs['href']?.[0]?.trim())
    .filter((h): h is string => Boolean(h));

  const metaByName = new Map<string, string[]>();
  for (const meta of doc.metaTags) {
    const name = (meta.attrs['name']?.[0] ?? meta.attrs['property']?.[0] ?? '').trim().toLowerCase();
    const content = (meta.attrs['content']?.[0] ?? '').trim();
    if (!name || !content) continue;
    const list = metaByName.get(name);
    if (list) list.push(content);
    else metaByName.set(name, [content]);
  }

  const detected: DetectedTechnology[] = [];

  for (const sig of TECH_SIGNATURES) {
    const evidence: TechEvidenceItem[] = [];
    const seenEvidence = new Set<string>();
    const addEvidence = (source: TechEvidenceItem['source'], detail: string) => {
      const key = `${source}:${detail}`;
      if (!seenEvidence.has(key)) {
        seenEvidence.add(key);
        evidence.push({ source, detail });
      }
    };

    if (sig.headers) {
      for (const rule of sig.headers) {
        const val = headersMap.get(rule.name.toLowerCase());
        if (val === undefined) continue;
        if (!rule.pattern || rule.pattern.test(val)) {
          addEvidence('header', `${rule.name.toLowerCase()}: ${truncateDetail(val, 80)}`);
        }
      }
    }

    if (sig.meta) {
      for (const rule of sig.meta) {
        const contents = metaByName.get(rule.name.toLowerCase()) ?? [];
        for (const content of contents) {
          if (rule.pattern.test(content)) {
            addEvidence('meta', `meta[name=${rule.name.toLowerCase()}]: ${truncateDetail(content, 80)}`);
          }
        }
      }
    }

    if (sig.scripts) {
      for (const src of scriptSrcs) {
        for (const pattern of sig.scripts) {
          if (pattern.test(src)) {
            addEvidence('script', truncateDetail(redactUrlForReceipt(src), 120));
            break;
          }
        }
      }
    }

    if (sig.links) {
      for (const href of linkHrefs) {
        for (const pattern of sig.links) {
          if (pattern.test(href)) {
            addEvidence('link', truncateDetail(redactUrlForReceipt(href), 120));
            break;
          }
        }
      }
    }

    if (sig.html) {
      for (const pattern of sig.html) {
        const match = pattern.exec(snapshot.html);
        if (match) {
          addEvidence('html', truncateDetail(match[0], 80));
        }
      }
    }

    if (sig.cookies) {
      for (const cookieName of cookieNames) {
        for (const pattern of sig.cookies) {
          if (pattern.test(cookieName)) {
            addEvidence('cookie', `cookie:${cookieName}`);
            break;
          }
        }
      }
    }

    if (evidence.length > 0) {
      evidence.sort((a, b) => {
        if (a.source !== b.source) return a.source < b.source ? -1 : 1;
        return a.detail < b.detail ? -1 : a.detail > b.detail ? 1 : 0;
      });
      const hasStrongSource = evidence.some(
        (e) => e.source === 'header' || e.source === 'meta' || e.source === 'script' || e.source === 'cookie',
      );
      const confidence: 'high' | 'medium' = evidence.length >= 2 || hasStrongSource ? 'high' : 'medium';
      detected.push({
        slug: sig.slug,
        name: sig.name,
        category: sig.category,
        confidence,
        evidence,
      });
    }
  }

  detected.sort((a, b) => {
    if (a.category !== b.category) return a.category < b.category ? -1 : 1;
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });

  const categories: Record<string, string[]> = {};
  for (const tech of detected) {
    const list = categories[tech.category] ?? [];
    list.push(tech.name);
    categories[tech.category] = list;
  }

  const findings: StackLensFinding[] = [];
  if (snapshot.statusCode < 200 || snapshot.statusCode >= 400) {
    findings.push({
      id: 'TECH_STACK_NON_2XX_STATUS',
      severity: 'warning',
      locator: safeUrl,
      message: `Target returned HTTP ${snapshot.statusCode}; error pages may omit production stack signatures.`,
      remediation: 'Run tech-stack detection against a canonical HTTP 200 HTML endpoint.',
    });
  }

  if (detected.length === 0) {
    findings.push({
      id: 'TECH_STACK_NO_SIGNATURES_MATCHED',
      severity: 'info',
      locator: safeUrl,
      message: `No known technology signatures matched in the HTTP headers, HTML, scripts, links, or cookie names for '${safeUrl}'.`,
      remediation: 'Verify the target serves HTML rather than an empty shell or API-only response.',
    });
  }

  const notTested: NotTestedItem[] = [
    {
      item: 'Client-side JavaScript runtime globals and post-hydration DOM',
      reason: 'Static HTTP response inspection does not execute browser JavaScript or inspect window globals.',
    },
    {
      item: 'Backend databases, internal microservices, and origin infrastructure behind CDNs',
      reason: 'Only technologies observable in public HTTP response headers, HTML markup, asset URLs, and Set-Cookie names can be detected.',
    },
    {
      item: 'Cookie values and authenticated session payloads',
      reason: 'Only Set-Cookie names are inspected; cookie values are stripped and never stored or emitted.',
    },
  ];

  const sortedSafeHeaders = Object.fromEntries(
    [...headersMap.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );

  const data: DetectTechStackData = {
    final_url: safeUrl,
    http_status: snapshot.statusCode,
    redirect_count: snapshot.redirectCount,
    server_header: headersMap.get('server') ?? null,
    powered_by_header: headersMap.get('x-powered-by') ?? null,
    total_detected: detected.length,
    technologies: detected,
    categories,
    cookie_names: cookieNames,
  };

  const summary =
    detected.length > 0
      ? `Detected ${detected.length} technology signature(s) across ${Object.keys(categories).length} category(ies) on '${safeUrl}'.`
      : `Completed tech-stack inspection for '${safeUrl}' with 0 matched signatures.`;

  return {
    data,
    findings,
    notTested,
    target: {
      url: safeUrl,
      status_code: snapshot.statusCode,
      headers: sortedSafeHeaders,
      cookie_names: cookieNames,
      html: snapshot.html,
    },
    summary,
  };
}

export async function detectTechStack(
  input: DetectTechStackInput,
  options: ToolExecutionOptions = {},
): Promise<StackLensReceiptV1<DetectTechStackData>> {
  validateDetectTechStackInput(input);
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

  const analysis = analyzeTechStackSnapshot({
    finalUrl: fetched.url,
    statusCode: fetched.status,
    redirectCount: fetched.redirectCount,
    headers: fetched.headers,
    html: fetched.bodyText,
  });

  return buildReceipt({
    tool: 'detect_tech_stack',
    target: analysis.target,
    summary: analysis.summary,
    data: analysis.data,
    findings: analysis.findings,
    notTested: analysis.notTested,
    timestampUtc: input.timestamp_utc,
  });
}
