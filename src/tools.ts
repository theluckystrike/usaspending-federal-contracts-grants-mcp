// Tool registry shared by the stdio and Cloudflare Worker entries.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  BUNDLE_URL,
  CHECK_URL,
  FREE_SERVERS_URL,
  InputError,
  REPO,
  SERVICES_URL,
  usaspendingAgencySpending,
  usaspendingAwardDetail,
  usaspendingNaicsSpending,
  usaspendingSearchAwards,
  usaspendingTopRecipients,
} from './core.js';
import type { FetchText } from './types.js';

export const VERSION = '1.0.0';

export const META = {
  alias: 'usaspending-federal-contracts-grants',
  metaDescription:
    'Live U.S. federal contracts, grants, agency budgets, top GovCon contractors, and NAICS procurement spending from api.usaspending.gov. Free keyless MCP server.',
  intro:
    'Live U.S. federal contracts, grants, agency spending, top GovCon contractors, and NAICS market totals for AI assistants, read directly from the official USAspending.gov API v2.',
};

export const TOOL_INFO = [
  {
    name: 'usaspending_search_awards',
    blurb: 'Search U.S. federal contracts, grants, IDVs, loans, and direct payments by keyword, recipient, agency, NAICS code, state, dollar range, or date range.',
  },
  {
    name: 'usaspending_award_detail',
    blurb: 'Retrieve full contract or grant award details by generated_unique_award_id, including obligations, ceiling value, period of performance, UEI, and competition metadata.',
  },
  {
    name: 'usaspending_agency_spending',
    blurb: 'Rank top U.S. federal agencies by budget authority or inspect a specific agency budget, obligations, outlays, and award transaction volume by fiscal year.',
  },
  {
    name: 'usaspending_top_recipients',
    blurb: 'Rank the largest federal prime contractors and grant recipients by obligated dollars, filterable by agency, award category, NAICS code, state, and date range.',
  },
  {
    name: 'usaspending_naics_spending',
    blurb: 'Rank federal contract spending by 6-digit NAICS industry code to size procurement markets and compare agency demand across sectors.',
  },
];

const RO = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;

function ok(data: Record<string, unknown> & { summary: string }) {
  return {
    content: [{ type: 'text' as const, text: `${data.summary}\n\n${JSON.stringify(data, null, 2)}` }],
    structuredContent: data,
  };
}

function fail(e: unknown) {
  const msg = e instanceof Error ? e.message : String(e);
  return {
    isError: true,
    content: [{ type: 'text' as const, text: `${e instanceof InputError ? 'Error' : 'Upstream USAspending API error'}: ${msg}` }],
  };
}

const wrap = <A>(fn: (a: A) => unknown) => async (a: A) => {
  try {
    return ok((await fn(a)) as any);
  } catch (e) {
    return fail(e);
  }
};

export function createServer(fetchText: FetchText): McpServer {
  const server = new McpServer({ name: REPO, version: VERSION, websiteUrl: FREE_SERVERS_URL } as any, {
    instructions:
      'Live U.S. federal contracts, grants, agency budgets, top GovCon contractors, and NAICS industry spending from official api.usaspending.gov/api/v2/ (no API key required). ' +
      'Use usaspending_search_awards to find contracts, grants, or IDVs by agency (supports codes like DOD, HHS, VA, NASA, DHS, GSA), recipient, keyword, NAICS, or date range; ' +
      'usaspending_award_detail to inspect full award records by generated_unique_award_id; ' +
      'usaspending_agency_spending to compare agency budgets or inspect one agency by fiscal year; ' +
      'usaspending_top_recipients to rank top GovCon prime contractors and grant recipients; ' +
      'and usaspending_naics_spending to analyze federal contract volume by 6-digit NAICS code. ' +
      `Browse more free live-data MCP servers at ${FREE_SERVERS_URL}, run readiness checks at ${CHECK_URL}, book an audit at ${SERVICES_URL}, or get commercial MCP servers in the Zovo Pro Bundle at ${BUNDLE_URL}.`,
  });

  server.registerTool(
    'usaspending_search_awards',
    {
      title: 'Search federal contracts and grants',
      description:
        'Search live U.S. federal contracts, grants, IDVs, loans, and direct payments on USAspending.gov by keyword, recipient name, awarding agency (e.g. "DOD", "HHS", "VA", "NASA", "DHS"), NAICS codes, state, dollar range, and date range.',
      inputSchema: {
        award_category: z
          .enum(['contracts', 'grants', 'idvs', 'loans', 'direct_payments', 'other'])
          .optional()
          .describe('Award category to search. Default "contracts".'),
        keywords: z
          .array(z.string())
          .optional()
          .describe('Optional keyword list (e.g. ["cybersecurity", "cloud"] or ["artificial intelligence"]).'),
        recipient_name: z.string().optional().describe('Optional contractor or grantee name filter (e.g. "Lockheed Martin", "Palantir", "Johns Hopkins").'),
        agency: z
          .string()
          .optional()
          .describe('Optional awarding agency abbreviation (e.g. "DOD", "HHS", "VA", "NASA", "DHS", "GSA", "DOE") or full agency name.'),
        naics_codes: z.array(z.string()).optional().describe('Optional NAICS industry codes (2 to 6 digits, e.g. ["541512", "541519"]).'),
        state_code: z.string().optional().describe('Optional 2-letter U.S. place-of-performance state code (e.g. "VA", "MD", "CA", "TX").'),
        min_amount: z.number().optional().describe('Optional minimum award obligation amount in USD.'),
        max_amount: z.number().optional().describe('Optional maximum award obligation amount in USD.'),
        start_date: z.string().optional().describe('Optional start date inclusive (YYYY-MM-DD). Defaults to 1 year ago.'),
        end_date: z.string().optional().describe('Optional end date inclusive (YYYY-MM-DD). Defaults to today.'),
        sort: z
          .enum(['Award Amount', 'Start Date', 'End Date', 'Recipient Name'])
          .optional()
          .describe('Sort field. Default "Award Amount".'),
        order: z.enum(['asc', 'desc']).optional().describe('Sort direction. Default "desc".'),
        limit: z.number().int().min(1).max(25).optional().describe('Maximum awards to return (1 to 25). Default 10.'),
        page: z.number().int().min(1).max(50).optional().describe('Results page number (1 to 50). Default 1.'),
      },
      annotations: { title: 'Search federal contracts and grants', ...RO },
    },
    wrap((a: any) => usaspendingSearchAwards(fetchText, a))
  );

  server.registerTool(
    'usaspending_award_detail',
    {
      title: 'Get federal award details',
      description:
        'Retrieve full structured details for a specific federal contract, grant, or IDV using its generated_unique_award_id (returned by usaspending_search_awards), including total obligations, outlays, contract ceiling, period of performance, recipient UEI and business categories, awarding/funding offices, and NAICS/PSC/set-aside competition metadata.',
      inputSchema: {
        award_id: z
          .string()
          .min(5)
          .describe('USAspending generated_unique_award_id (e.g. "CONT_AWD_HT940216C0001_9700_-NONE-_-NONE-").'),
      },
      annotations: { title: 'Get federal award details', ...RO },
    },
    wrap((a: any) => usaspendingAwardDetail(fetchText, a))
  );

  server.registerTool(
    'usaspending_agency_spending',
    {
      title: 'Get federal agency spending and budgets',
      description:
        'Compare top U.S. federal agencies by budget authority (when agency is omitted) or inspect one agency profile with budgetary resources, obligations, outlays, multi-year trend, and fiscal-year award totals (accepts abbreviations like "DOD", "HHS", "VA", "NASA", "DHS", "GSA", "TREAS" or 3-digit toptier codes like "097").',
      inputSchema: {
        agency: z
          .string()
          .optional()
          .describe('Optional federal agency abbreviation (e.g. "DOD", "HHS", "VA", "NASA") or 3-digit toptier code (e.g. "097"). Omit to rank top agencies.'),
        fiscal_year: z
          .number()
          .int()
          .min(2017)
          .max(2030)
          .optional()
          .describe('Optional federal fiscal year (2017 to 2030) when querying a specific agency. Defaults to the current federal fiscal year.'),
        limit: z.number().int().min(1).max(50).optional().describe('Maximum agencies to return when ranking top agencies (1 to 50). Default 15.'),
      },
      annotations: { title: 'Get federal agency spending and budgets', ...RO },
    },
    wrap((a: any) => usaspendingAgencySpending(fetchText, a))
  );

  server.registerTool(
    'usaspending_top_recipients',
    {
      title: 'Get top federal contractors and grant recipients',
      description:
        'Rank the largest U.S. federal prime contractors or grant recipients by obligated dollars over a time window, with optional filters for award category, agency, keywords, NAICS codes, and state.',
      inputSchema: {
        award_category: z
          .enum(['all', 'contracts', 'grants', 'idvs', 'loans', 'direct_payments', 'other'])
          .optional()
          .describe('Award category filter. Default "contracts". Use "all" to sum across contracts, grants, and all other awards.'),
        agency: z.string().optional().describe('Optional awarding agency abbreviation (e.g. "DOD", "HHS", "VA", "NASA") or full agency name.'),
        keywords: z.array(z.string()).optional().describe('Optional keyword filters (e.g. ["cybersecurity"]).'),
        naics_codes: z.array(z.string()).optional().describe('Optional NAICS industry codes (e.g. ["541512"]).'),
        state_code: z.string().optional().describe('Optional 2-letter U.S. place-of-performance state code (e.g. "VA").'),
        start_date: z.string().optional().describe('Optional start date inclusive (YYYY-MM-DD). Defaults to 1 year ago.'),
        end_date: z.string().optional().describe('Optional end date inclusive (YYYY-MM-DD). Defaults to today.'),
        limit: z.number().int().min(1).max(25).optional().describe('Maximum recipients to return (1 to 25). Default 10.'),
        page: z.number().int().min(1).max(50).optional().describe('Results page number (1 to 50). Default 1.'),
      },
      annotations: { title: 'Get top federal contractors and grant recipients', ...RO },
    },
    wrap((a: any) => usaspendingTopRecipients(fetchText, a))
  );

  server.registerTool(
    'usaspending_naics_spending',
    {
      title: 'Get federal contract spending by NAICS sector',
      description:
        'Rank U.S. federal contract obligations by 6-digit NAICS industry code to size GovCon markets, identify top procurement categories for an agency, or measure sector spending in a state.',
      inputSchema: {
        agency: z.string().optional().describe('Optional awarding agency abbreviation (e.g. "DOD", "HHS", "DHS", "VA", "NASA") or full agency name.'),
        keywords: z.array(z.string()).optional().describe('Optional keyword filters (e.g. ["software", "satellite"]).'),
        recipient_name: z.string().optional().describe('Optional contractor name filter.'),
        naics_codes: z.array(z.string()).optional().describe('Optional NAICS code prefix or exact filter (e.g. ["541512", "541519"]).'),
        state_code: z.string().optional().describe('Optional 2-letter U.S. place-of-performance state code (e.g. "VA", "CA").'),
        start_date: z.string().optional().describe('Optional start date inclusive (YYYY-MM-DD). Defaults to 1 year ago.'),
        end_date: z.string().optional().describe('Optional end date inclusive (YYYY-MM-DD). Defaults to today.'),
        limit: z.number().int().min(1).max(25).optional().describe('Maximum NAICS sectors to return (1 to 25). Default 10.'),
        page: z.number().int().min(1).max(50).optional().describe('Results page number (1 to 50). Default 1.'),
      },
      annotations: { title: 'Get federal contract spending by NAICS sector', ...RO },
    },
    wrap((a: any) => usaspendingNaicsSpending(fetchText, a))
  );

  return server;
}
