import { buildReceipt } from '../receipt.ts';
import { redactUrlForReceipt, safeFetch, validatePublicUrl } from '../ssrf.ts';
import { validateCompareSitesInput } from '../validation.ts';
import {
  analyzeSecurityHeadersSnapshot,
  probeHttpsRedirect,
  type AuditSecurityHeadersData,
  type SecurityGrade,
} from './auditSecurityHeaders.ts';
import {
  analyzeSeoMetadataSnapshot,
  fetchRobotsTxt,
  type AuditSeoMetadataData,
} from './auditSeoMetadata.ts';
import {
  analyzeTechStackSnapshot,
  type DetectTechStackData,
} from './detectTechStack.ts';
import {
  FetchLimitError,
  OperationalFetchError,
  SsrfBlockedError,
  type CompareSitesInput,
  type NotTestedItem,
  type StackLensFinding,
  type StackLensReceiptV1,
  type ToolExecutionOptions,
} from '../types.ts';

export interface ComparedSiteProfile {
  requested_url: string;
  final_url: string;
  http_status: number;
  redirect_count: number;
  tech_stack: DetectTechStackData;
  security: AuditSecurityHeadersData;
  seo: AuditSeoMetadataData;
}

export interface HeaderComparisonRow {
  header: string;
  status_a: 'pass' | 'weak' | 'missing';
  status_b: 'pass' | 'weak' | 'missing';
}

export interface CompareSitesData extends Record<string, unknown> {
  site_a: ComparedSiteProfile;
  site_b: ComparedSiteProfile;
  tech_diff: {
    shared: string[];
    only_in_a: string[];
    only_in_b: string[];
  };
  security_diff: {
    score_a: number;
    score_b: number;
    grade_a: SecurityGrade;
    grade_b: SecurityGrade;
    score_delta: number;
    winner: 'site_a' | 'site_b' | 'tie';
    header_comparison: HeaderComparisonRow[];
  };
  seo_diff: {
    score_a: number;
    score_b: number;
    grade_a: SecurityGrade;
    grade_b: SecurityGrade;
    score_delta: number;
    winner: 'site_a' | 'site_b' | 'tie';
  };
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

async function inspectOneSite(
  rawUrl: string,
  checkHttpsRedirect: boolean,
  checkRobotsTxt: boolean,
  options: ToolExecutionOptions,
) {
  const initialParsed = validatePublicUrl(rawUrl);
  const safeRequested = redactUrlForReceipt(rawUrl);

  let fetched;
  try {
    fetched = await safeFetch(rawUrl, {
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
    rethrowAsOperationalError(error, `Failed to fetch '${safeRequested}'`);
  }

  if (fetched.status >= 500) {
    throw new OperationalFetchError(
      `Upstream server error HTTP ${fetched.status} fetching '${safeRequested}'`,
      502,
    );
  }

  const [redirectProbe, robotsTxt] = await Promise.all([
    probeHttpsRedirect(initialParsed, fetched.url, fetched.redirectChain, checkHttpsRedirect, options),
    fetchRobotsTxt(fetched.url, checkRobotsTxt, options),
  ]);

  const tech = analyzeTechStackSnapshot({
    finalUrl: fetched.url,
    statusCode: fetched.status,
    redirectCount: fetched.redirectCount,
    headers: fetched.headers,
    html: fetched.bodyText,
  });

  const security = analyzeSecurityHeadersSnapshot({
    finalUrl: fetched.url,
    statusCode: fetched.status,
    headers: fetched.headers,
    httpsRedirectStatus: redirectProbe.status,
    extraNotTested: redirectProbe.notTested,
  });

  const seo = analyzeSeoMetadataSnapshot({
    finalUrl: fetched.url,
    statusCode: fetched.status,
    headers: fetched.headers,
    html: fetched.bodyText,
    robotsTxt,
  });

  const profile: ComparedSiteProfile = {
    requested_url: safeRequested,
    final_url: fetched.url,
    http_status: fetched.status,
    redirect_count: fetched.redirectCount,
    tech_stack: tech.data,
    security: security.data,
    seo: seo.data,
  };

  return {
    profile,
    findings: [...tech.findings, ...security.findings, ...seo.findings],
    notTested: [...tech.notTested, ...security.notTested, ...seo.notTested],
    target: {
      tech: tech.target,
      security: security.target,
      seo: seo.target,
    },
  };
}

function dedupeNotTested(items: readonly NotTestedItem[]): NotTestedItem[] {
  const seen = new Set<string>();
  const out: NotTestedItem[] = [];
  for (const item of items) {
    const key = `${item.item}::${item.reason}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(item);
    }
  }
  return out;
}

export async function compareSites(
  input: CompareSitesInput,
  options: ToolExecutionOptions = {},
): Promise<StackLensReceiptV1<CompareSitesData>> {
  validateCompareSitesInput(input);
  // Validate both URLs upfront so SSRF on either blocks before any network call
  validatePublicUrl(input.url_a);
  validatePublicUrl(input.url_b);

  const checkHttps = input.check_https_redirect !== false;
  const checkRobots = input.check_robots_txt !== false;

  const [siteA, siteB] = await Promise.all([
    inspectOneSite(input.url_a, checkHttps, checkRobots, options),
    inspectOneSite(input.url_b, checkHttps, checkRobots, options),
  ]);

  const techNamesA = new Set(siteA.profile.tech_stack.technologies.map((t) => t.name));
  const techNamesB = new Set(siteB.profile.tech_stack.technologies.map((t) => t.name));

  const shared = [...techNamesA].filter((n) => techNamesB.has(n)).sort();
  const onlyInA = [...techNamesA].filter((n) => !techNamesB.has(n)).sort();
  const onlyInB = [...techNamesB].filter((n) => !techNamesA.has(n)).sort();

  const headerKeys = Object.keys(siteA.profile.security.headers_audited) as Array<
    keyof AuditSecurityHeadersData['headers_audited']
  >;
  const headerComparison: HeaderComparisonRow[] = headerKeys.map((header) => ({
    header,
    status_a: siteA.profile.security.headers_audited[header].status,
    status_b: siteB.profile.security.headers_audited[header].status,
  }));

  const secA = siteA.profile.security.security_score;
  const secB = siteB.profile.security.security_score;
  const seoA = siteA.profile.seo.seo_score;
  const seoB = siteB.profile.seo.seo_score;

  const data: CompareSitesData = {
    site_a: siteA.profile,
    site_b: siteB.profile,
    tech_diff: {
      shared,
      only_in_a: onlyInA,
      only_in_b: onlyInB,
    },
    security_diff: {
      score_a: secA,
      score_b: secB,
      grade_a: siteA.profile.security.grade,
      grade_b: siteB.profile.security.grade,
      score_delta: secA - secB,
      winner: secA > secB ? 'site_a' : secB > secA ? 'site_b' : 'tie',
      header_comparison: headerComparison,
    },
    seo_diff: {
      score_a: seoA,
      score_b: seoB,
      grade_a: siteA.profile.seo.grade,
      grade_b: siteB.profile.seo.grade,
      score_delta: seoA - seoB,
      winner: seoA > seoB ? 'site_a' : seoB > seoA ? 'site_b' : 'tie',
    },
  };

  const taggedFindings: StackLensFinding[] = [
    ...siteA.findings.map((f) => ({ ...f, locator: `[Site A] ${f.locator}` })),
    ...siteB.findings.map((f) => ({ ...f, locator: `[Site B] ${f.locator}` })),
  ];

  const hostA = new URL(siteA.profile.final_url).hostname;
  const hostB = new URL(siteB.profile.final_url).hostname;
  const summary = `Compared ${hostA} (Security ${siteA.profile.security.grade}/${secA}, SEO ${siteA.profile.seo.grade}/${seoA}, ${techNamesA.size} tech) vs ${hostB} (Security ${siteB.profile.security.grade}/${secB}, SEO ${siteB.profile.seo.grade}/${seoB}, ${techNamesB.size} tech).`;

  return buildReceipt({
    tool: 'compare_sites',
    target: {
      site_a: siteA.target,
      site_b: siteB.target,
    },
    summary,
    data,
    findings: taggedFindings,
    notTested: dedupeNotTested([...siteA.notTested, ...siteB.notTested]),
    timestampUtc: input.timestamp_utc,
  });
}
