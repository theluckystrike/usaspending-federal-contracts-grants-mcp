// Pure domain logic for USAspending.gov API v2.
// No runtime-specific globals; works identically in Cloudflare Workers and Node stdio.
import type { FetchText } from './types.js';

export const REPO = 'usaspending-federal-contracts-grants-mcp';
export const FREE_SERVERS_URL = 'https://www.mcpstamp.com/free-servers/';
export const CHECK_URL = 'https://www.mcpstamp.com/check/';
export const SERVICES_URL = 'https://www.mcpstamp.com/services/#audit';
export const BUNDLE_URL = 'https://mcp.zovo.one/buy/bundle?src=gh.usaspending-federal-contracts-grants-mcp';

export const API_BASE = 'https://api.usaspending.gov/api/v2';

export class InputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InputError';
  }
}

export interface AgencyEntry {
  code: string;
  abbreviation: string;
  name: string;
}

export const AGENCY_DIRECTORY: readonly AgencyEntry[] = [
  { code: '097', abbreviation: 'DOD', name: 'Department of Defense' },
  { code: '075', abbreviation: 'HHS', name: 'Department of Health and Human Services' },
  { code: '020', abbreviation: 'TREAS', name: 'Department of the Treasury' },
  { code: '036', abbreviation: 'VA', name: 'Department of Veterans Affairs' },
  { code: '028', abbreviation: 'SSA', name: 'Social Security Administration' },
  { code: '012', abbreviation: 'USDA', name: 'Department of Agriculture' },
  { code: '091', abbreviation: 'ED', name: 'Department of Education' },
  { code: '069', abbreviation: 'DOT', name: 'Department of Transportation' },
  { code: '070', abbreviation: 'DHS', name: 'Department of Homeland Security' },
  { code: '086', abbreviation: 'HUD', name: 'Department of Housing and Urban Development' },
  { code: '089', abbreviation: 'DOE', name: 'Department of Energy' },
  { code: '015', abbreviation: 'DOJ', name: 'Department of Justice' },
  { code: '019', abbreviation: 'DOS', name: 'Department of State' },
  { code: '014', abbreviation: 'DOI', name: 'Department of the Interior' },
  { code: '013', abbreviation: 'DOC', name: 'Department of Commerce' },
  { code: '068', abbreviation: 'EPA', name: 'Environmental Protection Agency' },
  { code: '080', abbreviation: 'NASA', name: 'National Aeronautics and Space Administration' },
  { code: '047', abbreviation: 'GSA', name: 'General Services Administration' },
  { code: '073', abbreviation: 'SBA', name: 'Small Business Administration' },
  { code: '049', abbreviation: 'NSF', name: 'National Science Foundation' },
  { code: '024', abbreviation: 'OPM', name: 'Office of Personnel Management' },
  { code: '072', abbreviation: 'USAID', name: 'Agency for International Development' },
];

export type AwardCategory = 'contracts' | 'grants' | 'idvs' | 'loans' | 'direct_payments' | 'other';

export const AWARD_TYPE_CODES: Record<AwardCategory, string[]> = {
  contracts: ['A', 'B', 'C', 'D'],
  grants: ['02', '03', '04', '05'],
  idvs: ['IDV_A', 'IDV_B', 'IDV_B_A', 'IDV_B_B', 'IDV_B_C', 'IDV_C', 'IDV_D', 'IDV_E'],
  loans: ['07', '08'],
  direct_payments: ['06', '10'],
  other: ['09', '11', '-1'],
};

export function resolveAgency(input: string): { code?: string; name: string; abbreviation?: string } {
  const trimmed = input.trim();
  if (!trimmed) throw new InputError('agency cannot be empty');
  const upper = trimmed.toUpperCase();
  const byAbbr = AGENCY_DIRECTORY.find((a) => a.abbreviation === upper);
  if (byAbbr) return byAbbr;
  const byCode = AGENCY_DIRECTORY.find((a) => a.code === trimmed);
  if (byCode) return byCode;
  const byName = AGENCY_DIRECTORY.find((a) => a.name.toLowerCase() === trimmed.toLowerCase());
  if (byName) return byName;
  if (/^\d{3,4}$/.test(trimmed)) return { code: trimmed, name: trimmed };
  return { name: trimmed };
}

export function assertIsoDate(value: string, label: string): string {
  const s = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    throw new InputError(`${label} must be formatted as YYYY-MM-DD`);
  }
  return s;
}

export function defaultTimePeriod(startDate?: string, endDate?: string): { start_date: string; end_date: string } {
  const now = new Date();
  const end = endDate ? assertIsoDate(endDate, 'end_date') : now.toISOString().slice(0, 10);
  if (startDate) {
    const start = assertIsoDate(startDate, 'start_date');
    if (start > end) throw new InputError('start_date must be on or before end_date');
    return { start_date: start, end_date: end };
  }
  const oneYearAgo = new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000);
  return { start_date: oneYearAgo.toISOString().slice(0, 10), end_date: end };
}

export function formatUsd(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return 'N/A';
  const abs = Math.abs(amount);
  const sign = amount < 0 ? '-' : '';
  if (abs >= 1e12) return `${sign}$${(abs / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(1)}K`;
  return `${sign}$${abs.toFixed(0)}`;
}

function normalizeStateCode(code: string): string {
  const s = code.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(s)) throw new InputError('state_code must be a 2-letter U.S. state or territory code (e.g. "VA", "CA", "DC")');
  return s;
}

function normalizeNaicsCodes(codes: string[]): string[] {
  const cleaned = codes.map((c) => c.trim()).filter(Boolean);
  for (const c of cleaned) {
    if (!/^\d{2,6}$/.test(c)) {
      throw new InputError(`Invalid NAICS code "${c}". Expected 2 to 6 digits (e.g. "541512").`);
    }
  }
  return cleaned;
}

function currentFederalFiscalYear(): number {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth() + 1; // 1-12
  return m >= 10 ? y + 1 : y;
}

async function fetchJson<T>(fetchText: FetchText, path: string, opts?: { method?: 'GET' | 'POST'; body?: unknown; cacheTtl?: number }): Promise<T> {
  const url = `${API_BASE}${path}`;
  const raw = await fetchText(url, {
    method: opts?.method ?? 'GET',
    body: opts?.body !== undefined ? JSON.stringify(opts.body) : undefined,
    cacheTtl: opts?.cacheTtl ?? 300,
  });
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new Error('Upstream USAspending API returned invalid JSON');
  }
}

export interface SearchAwardsArgs {
  award_category?: AwardCategory;
  keywords?: string[];
  recipient_name?: string;
  agency?: string;
  naics_codes?: string[];
  state_code?: string;
  min_amount?: number;
  max_amount?: number;
  start_date?: string;
  end_date?: string;
  sort?: 'Award Amount' | 'Start Date' | 'End Date' | 'Recipient Name';
  order?: 'asc' | 'desc';
  limit?: number;
  page?: number;
}

export async function usaspendingSearchAwards(fetchText: FetchText, args: SearchAwardsArgs = {}) {
  const category: AwardCategory = args.award_category ?? 'contracts';
  const period = defaultTimePeriod(args.start_date, args.end_date);
  const limit = Math.min(Math.max(args.limit ?? 10, 1), 25);
  const page = Math.min(Math.max(args.page ?? 1, 1), 50);

  const filters: Record<string, unknown> = {
    award_type_codes: AWARD_TYPE_CODES[category],
    time_period: [period],
  };

  if (args.keywords && args.keywords.length > 0) {
    const cleaned = args.keywords.map((k) => k.trim()).filter(Boolean);
    if (cleaned.length > 0) filters.keywords = cleaned;
  }
  if (args.recipient_name?.trim()) {
    filters.recipient_search_text = [args.recipient_name.trim()];
  }
  if (args.agency?.trim()) {
    const ag = resolveAgency(args.agency);
    filters.agencies = [{ type: 'awarding', tier: 'toptier', name: ag.name }];
  }
  if (args.naics_codes && args.naics_codes.length > 0) {
    filters.naics_codes = { require: normalizeNaicsCodes(args.naics_codes) };
  }
  if (args.state_code?.trim()) {
    filters.place_of_performance_locations = [{ country: 'USA', state: normalizeStateCode(args.state_code) }];
  }
  if (args.min_amount !== undefined || args.max_amount !== undefined) {
    if (args.min_amount !== undefined && args.max_amount !== undefined && args.min_amount > args.max_amount) {
      throw new InputError('min_amount must be less than or equal to max_amount');
    }
    const range: Record<string, number> = {};
    if (args.min_amount !== undefined) range.lower_bound = args.min_amount;
    if (args.max_amount !== undefined) range.upper_bound = args.max_amount;
    filters.award_amounts = [range];
  }

  const payload = {
    fields: [
      'Award ID',
      'Recipient Name',
      'Award Amount',
      'Start Date',
      'End Date',
      'Awarding Agency',
      'Awarding Sub Agency',
      'Description',
      'Place of Performance State Code',
      'generated_internal_id',
    ],
    filters,
    limit,
    page,
    sort: args.sort ?? 'Award Amount',
    order: args.order ?? 'desc',
  };

  const data = await fetchJson<{
    results?: Array<Record<string, unknown>>;
    page_metadata?: { page?: number; hasNext?: boolean };
  }>(fetchText, '/search/spending_by_award/', { method: 'POST', body: payload, cacheTtl: 300 });

  const results = (data.results ?? []).map((r) => {
    const generatedId = String(r.generated_internal_id ?? '');
    return {
      generated_unique_award_id: generatedId || null,
      award_id: (r['Award ID'] as string) ?? null,
      recipient_name: (r['Recipient Name'] as string) ?? null,
      award_amount: typeof r['Award Amount'] === 'number' ? r['Award Amount'] : null,
      start_date: (r['Start Date'] as string) ?? null,
      end_date: (r['End Date'] as string) ?? null,
      awarding_agency: (r['Awarding Agency'] as string) ?? null,
      awarding_sub_agency: (r['Awarding Sub Agency'] as string) ?? null,
      state_code: (r['Place of Performance State Code'] as string) ?? null,
      description: (r['Description'] as string) ?? null,
      usaspending_url: generatedId ? `https://www.usaspending.gov/award/${encodeURIComponent(generatedId)}` : null,
    };
  });

  const top = results[0];
  const summary =
    results.length === 0
      ? `No U.S. federal ${category} matched the search filters for ${period.start_date} to ${period.end_date}.`
      : `Found ${results.length} federal ${category} (${period.start_date} to ${period.end_date}). Top result: ${top.recipient_name ?? 'Unknown'} (${formatUsd(top.award_amount)}) from ${top.awarding_agency ?? 'Unknown agency'} [${top.award_id ?? top.generated_unique_award_id ?? 'N/A'}].`;

  return {
    summary,
    award_category: category,
    time_period: period,
    page: data.page_metadata?.page ?? page,
    has_next_page: Boolean(data.page_metadata?.hasNext),
    count: results.length,
    results,
  };
}

export interface AwardDetailArgs {
  award_id: string;
}

export async function usaspendingAwardDetail(fetchText: FetchText, args: AwardDetailArgs) {
  const id = args.award_id?.trim();
  if (!id || id.length < 5) {
    throw new InputError('award_id must be a valid USAspending generated_unique_award_id (e.g. "CONT_AWD_HT940216C0001_9700_-NONE-_-NONE-")');
  }
  if (/[/?#\\\s]/.test(id)) {
    throw new InputError('award_id contains invalid characters');
  }

  const raw = await fetchJson<Record<string, any>>(fetchText, `/awards/${encodeURIComponent(id)}/`, {
    method: 'GET',
    cacheTtl: 900,
  });

  const recipient = raw.recipient ?? {};
  const recLoc = recipient.location ?? {};
  const pop = raw.place_of_performance ?? {};
  const contractData = raw.latest_transaction_contract_data ?? {};

  const detail = {
    generated_unique_award_id: raw.generated_unique_award_id ?? id,
    piid: raw.piid ?? null,
    fain: raw.fain ?? null,
    uri: raw.uri ?? null,
    category: raw.category ?? null,
    type: raw.type ?? null,
    type_description: raw.type_description ?? null,
    description: raw.description ?? null,
    total_obligation: typeof raw.total_obligation === 'number' ? raw.total_obligation : null,
    total_outlay: typeof raw.total_outlay === 'number' ? raw.total_outlay : null,
    base_and_all_options: typeof raw.base_and_all_options === 'number' ? raw.base_and_all_options : null,
    base_exercised_options: typeof raw.base_exercised_options === 'number' ? raw.base_exercised_options : null,
    date_signed: raw.date_signed ?? null,
    period_of_performance: {
      start_date: raw.period_of_performance?.start_date ?? null,
      end_date: raw.period_of_performance?.end_date ?? null,
      potential_end_date: raw.period_of_performance?.potential_end_date ?? null,
      last_modified_date: raw.period_of_performance?.last_modified_date ?? null,
    },
    recipient: {
      name: recipient.recipient_name ?? null,
      uei: recipient.recipient_uei ?? null,
      parent_name: recipient.parent_recipient_name ?? null,
      parent_uei: recipient.parent_recipient_uei ?? null,
      business_categories: Array.isArray(recipient.business_categories) ? recipient.business_categories : [],
      city: recLoc.city_name ?? null,
      state: recLoc.state_code ?? null,
      country: recLoc.country_name ?? null,
    },
    awarding_agency: {
      name: raw.awarding_agency?.toptier_agency?.name ?? null,
      abbreviation: raw.awarding_agency?.toptier_agency?.abbreviation ?? null,
      code: raw.awarding_agency?.toptier_agency?.code ?? null,
      subtier_name: raw.awarding_agency?.subtier_agency?.name ?? null,
      office_name: raw.awarding_agency?.office_agency_name ?? null,
    },
    funding_agency: {
      name: raw.funding_agency?.toptier_agency?.name ?? null,
      abbreviation: raw.funding_agency?.toptier_agency?.abbreviation ?? null,
      subtier_name: raw.funding_agency?.subtier_agency?.name ?? null,
    },
    place_of_performance: {
      city: pop.city_name ?? null,
      state: pop.state_code ?? null,
      country: pop.country_name ?? null,
      congressional_code: pop.congressional_code ?? null,
    },
    contract_metadata: raw.latest_transaction_contract_data
      ? {
          naics: contractData.naics ?? null,
          naics_description: contractData.naics_description ?? null,
          product_or_service_code: contractData.product_or_service_code ?? null,
          product_or_service_description: contractData.product_or_service_description ?? null,
          extent_competed: contractData.extent_competed_description ?? contractData.extent_competed ?? null,
          type_set_aside: contractData.type_set_aside_description ?? contractData.type_set_aside ?? null,
          pricing_type: contractData.type_of_contract_pricing_description ?? null,
        }
      : null,
    usaspending_url: `https://www.usaspending.gov/award/${encodeURIComponent(raw.generated_unique_award_id ?? id)}`,
  };

  const label = detail.piid ?? detail.fain ?? detail.generated_unique_award_id;
  const summary = `Award ${label} (${detail.type_description ?? detail.category ?? 'federal award'}) to ${detail.recipient.name ?? 'Unknown recipient'} from ${detail.awarding_agency.name ?? 'Unknown agency'}: ${formatUsd(detail.total_obligation)} obligated${detail.base_and_all_options ? ` (${formatUsd(detail.base_and_all_options)} ceiling)` : ''}.`;

  return { summary, award: detail };
}

export interface AgencySpendingArgs {
  agency?: string;
  fiscal_year?: number;
  limit?: number;
}

export async function usaspendingAgencySpending(fetchText: FetchText, args: AgencySpendingArgs = {}) {
  if (!args.agency?.trim()) {
    const limit = Math.min(Math.max(args.limit ?? 15, 1), 50);
    const data = await fetchJson<{ results?: Array<Record<string, any>> }>(
      fetchText,
      '/references/toptier_agencies/?sort=budget_authority_amount&order=desc',
      { method: 'GET', cacheTtl: 1800 }
    );
    const agencies = (data.results ?? []).slice(0, limit).map((a) => ({
      toptier_code: a.toptier_code ?? null,
      abbreviation: a.abbreviation ?? null,
      agency_name: a.agency_name ?? null,
      active_fy: a.active_fy ? Number(a.active_fy) : null,
      active_fq: a.active_fq ? Number(a.active_fq) : null,
      budget_authority_amount: typeof a.budget_authority_amount === 'number' ? a.budget_authority_amount : null,
      obligated_amount: typeof a.obligated_amount === 'number' ? a.obligated_amount : null,
      outlay_amount: typeof a.outlay_amount === 'number' ? a.outlay_amount : null,
      share_of_federal_budget_pct:
        typeof a.percentage_of_total_budget_authority === 'number'
          ? Number((a.percentage_of_total_budget_authority * 100).toFixed(2))
          : null,
      agency_slug: a.agency_slug ?? null,
    }));

    const top = agencies[0];
    const summary = top
      ? `Top ${agencies.length} U.S. federal agencies by budget authority (FY${top.active_fy ?? 'current'}). #1: ${top.agency_name} (${top.abbreviation}) with ${formatUsd(top.budget_authority_amount)} budget authority and ${formatUsd(top.obligated_amount)} obligated.`
      : 'No federal agency spending data returned.';

    return {
      summary,
      mode: 'top_agencies',
      count: agencies.length,
      agencies,
    };
  }

  const resolved = resolveAgency(args.agency);
  if (!resolved.code) {
    throw new InputError(
      `Unknown agency "${args.agency}". Pass a federal agency abbreviation (e.g. DOD, HHS, VA, NASA, DHS, GSA, DOE, DOJ, DOT, EPA, TREAS) or a 3-digit toptier code (e.g. "097").`
    );
  }

  const fy = args.fiscal_year ?? currentFederalFiscalYear();
  if (!Number.isInteger(fy) || fy < 2017 || fy > 2030) {
    throw new InputError('fiscal_year must be an integer between 2017 and 2030');
  }

  const code = resolved.code;
  const [overview, budgetRes, awardsSummary] = await Promise.all([
    fetchJson<Record<string, any>>(fetchText, `/agency/${encodeURIComponent(code)}/?fiscal_year=${fy}`, {
      method: 'GET',
      cacheTtl: 1800,
    }),
    fetchJson<{ agency_data_by_year?: Array<Record<string, any>> }>(
      fetchText,
      `/agency/${encodeURIComponent(code)}/budgetary_resources/`,
      { method: 'GET', cacheTtl: 1800 }
    ),
    fetchJson<Record<string, any>>(fetchText, `/agency/${encodeURIComponent(code)}/awards/?fiscal_year=${fy}`, {
      method: 'GET',
      cacheTtl: 900,
    }).catch(() => null),
  ]);

  const years = budgetRes.agency_data_by_year ?? [];
  const fyBudget =
    years.find((y) => y.fiscal_year === fy && y.agency_budgetary_resources !== null) ??
    years.find((y) => y.agency_budgetary_resources !== null) ??
    null;

  const profile = {
    toptier_code: overview.toptier_code ?? code,
    abbreviation: overview.abbreviation ?? resolved.abbreviation ?? null,
    name: overview.name ?? resolved.name,
    requested_fiscal_year: fy,
    budget_fiscal_year: fyBudget?.fiscal_year ?? fy,
    mission: overview.mission ?? null,
    website: overview.website ?? null,
    subtier_agency_count: overview.subtier_agency_count ?? null,
    about_agency_data: overview.about_agency_data ?? null,
    budgetary_resources: fyBudget?.agency_budgetary_resources ?? null,
    total_obligated: fyBudget?.agency_total_obligated ?? null,
    total_outlayed: fyBudget?.agency_total_outlayed ?? null,
    federal_total_budgetary_resources: fyBudget?.total_budgetary_resources ?? null,
    award_obligations_fy: typeof awardsSummary?.obligations === 'number' ? awardsSummary.obligations : null,
    award_transaction_count_fy: typeof awardsSummary?.transaction_count === 'number' ? awardsSummary.transaction_count : null,
    latest_award_action_date: awardsSummary?.latest_action_date ?? null,
    recent_fiscal_years: years
      .filter((y) => y.agency_budgetary_resources !== null)
      .slice(0, 5)
      .map((y) => ({
        fiscal_year: y.fiscal_year,
        budgetary_resources: y.agency_budgetary_resources,
        total_obligated: y.agency_total_obligated,
        total_outlayed: y.agency_total_outlayed,
      })),
  };

  const summary = `${profile.name} (${profile.abbreviation ?? profile.toptier_code}) FY${profile.budget_fiscal_year}: ${formatUsd(profile.budgetary_resources)} budgetary resources, ${formatUsd(profile.total_obligated)} obligated, ${formatUsd(profile.total_outlayed)} outlayed${profile.award_obligations_fy ? `, and ${formatUsd(profile.award_obligations_fy)} in FY${fy} award obligations` : ''}.`;

  return {
    summary,
    mode: 'agency_profile',
    agency: profile,
  };
}

export interface TopRecipientsArgs {
  award_category?: AwardCategory | 'all';
  agency?: string;
  keywords?: string[];
  naics_codes?: string[];
  state_code?: string;
  start_date?: string;
  end_date?: string;
  limit?: number;
  page?: number;
}

export async function usaspendingTopRecipients(fetchText: FetchText, args: TopRecipientsArgs = {}) {
  const category = args.award_category ?? 'contracts';
  const period = defaultTimePeriod(args.start_date, args.end_date);
  const limit = Math.min(Math.max(args.limit ?? 10, 1), 25);
  const page = Math.min(Math.max(args.page ?? 1, 1), 50);

  const filters: Record<string, unknown> = {
    time_period: [period],
  };
  if (category !== 'all') {
    filters.award_type_codes = AWARD_TYPE_CODES[category];
  }
  if (args.agency?.trim()) {
    const ag = resolveAgency(args.agency);
    filters.agencies = [{ type: 'awarding', tier: 'toptier', name: ag.name }];
  }
  if (args.keywords && args.keywords.length > 0) {
    const cleaned = args.keywords.map((k) => k.trim()).filter(Boolean);
    if (cleaned.length > 0) filters.keywords = cleaned;
  }
  if (args.naics_codes && args.naics_codes.length > 0) {
    filters.naics_codes = { require: normalizeNaicsCodes(args.naics_codes) };
  }
  if (args.state_code?.trim()) {
    filters.place_of_performance_locations = [{ country: 'USA', state: normalizeStateCode(args.state_code) }];
  }

  const data = await fetchJson<{
    results?: Array<Record<string, any>>;
    page_metadata?: { page?: number; hasNext?: boolean };
  }>(fetchText, '/search/spending_by_category/recipient/', {
    method: 'POST',
    body: { filters, limit, page },
    cacheTtl: 600,
  });

  const results = (data.results ?? []).map((r, idx) => ({
    rank: (page - 1) * limit + idx + 1,
    recipient_name: r.name ?? null,
    uei: r.uei ?? null,
    duns_or_code: r.code ?? null,
    recipient_id: r.recipient_id ?? null,
    obligated_amount: typeof r.amount === 'number' ? r.amount : null,
    usaspending_url: r.recipient_id ? `https://www.usaspending.gov/recipient/${encodeURIComponent(r.recipient_id)}/latest` : null,
  }));

  const top = results[0];
  const summary =
    results.length === 0
      ? `No recipients found for ${category} (${period.start_date} to ${period.end_date}).`
      : `Top ${results.length} federal ${category} recipients (${period.start_date} to ${period.end_date}). #1: ${top.recipient_name ?? 'Unknown'} with ${formatUsd(top.obligated_amount)} obligated${top.uei ? ` (UEI ${top.uei})` : ''}.`;

  return {
    summary,
    award_category: category,
    time_period: period,
    page: data.page_metadata?.page ?? page,
    has_next_page: Boolean(data.page_metadata?.hasNext),
    count: results.length,
    results,
  };
}

export interface NaicsSpendingArgs {
  agency?: string;
  keywords?: string[];
  recipient_name?: string;
  naics_codes?: string[];
  state_code?: string;
  start_date?: string;
  end_date?: string;
  limit?: number;
  page?: number;
}

export async function usaspendingNaicsSpending(fetchText: FetchText, args: NaicsSpendingArgs = {}) {
  const period = defaultTimePeriod(args.start_date, args.end_date);
  const limit = Math.min(Math.max(args.limit ?? 10, 1), 25);
  const page = Math.min(Math.max(args.page ?? 1, 1), 50);

  const filters: Record<string, unknown> = {
    award_type_codes: AWARD_TYPE_CODES.contracts,
    time_period: [period],
  };
  if (args.agency?.trim()) {
    const ag = resolveAgency(args.agency);
    filters.agencies = [{ type: 'awarding', tier: 'toptier', name: ag.name }];
  }
  if (args.keywords && args.keywords.length > 0) {
    const cleaned = args.keywords.map((k) => k.trim()).filter(Boolean);
    if (cleaned.length > 0) filters.keywords = cleaned;
  }
  if (args.recipient_name?.trim()) {
    filters.recipient_search_text = [args.recipient_name.trim()];
  }
  if (args.naics_codes && args.naics_codes.length > 0) {
    filters.naics_codes = { require: normalizeNaicsCodes(args.naics_codes) };
  }
  if (args.state_code?.trim()) {
    filters.place_of_performance_locations = [{ country: 'USA', state: normalizeStateCode(args.state_code) }];
  }

  const data = await fetchJson<{
    results?: Array<Record<string, any>>;
    page_metadata?: { page?: number; hasNext?: boolean };
  }>(fetchText, '/search/spending_by_category/naics/', {
    method: 'POST',
    body: { filters, limit, page },
    cacheTtl: 600,
  });

  const results = (data.results ?? []).map((r, idx) => ({
    rank: (page - 1) * limit + idx + 1,
    naics_code: r.code ?? null,
    naics_description: r.name ?? null,
    obligated_amount: typeof r.amount === 'number' ? r.amount : null,
  }));

  const top = results[0];
  const summary =
    results.length === 0
      ? `No NAICS spending data found for ${period.start_date} to ${period.end_date}.`
      : `Top ${results.length} NAICS federal contract sectors (${period.start_date} to ${period.end_date}). #1: ${top.naics_code} (${top.naics_description ?? 'Unknown'}) at ${formatUsd(top.obligated_amount)}.`;

  return {
    summary,
    time_period: period,
    page: data.page_metadata?.page ?? page,
    has_next_page: Boolean(data.page_metadata?.hasNext),
    count: results.length,
    results,
  };
}
