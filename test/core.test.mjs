import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatUsd,
  InputError,
  resolveAgency,
  usaspendingAgencySpending,
  usaspendingAwardDetail,
  usaspendingNaicsSpending,
  usaspendingSearchAwards,
  usaspendingTopRecipients,
} from '../dist/core.js';

test('resolveAgency maps abbreviations, codes, and names', () => {
  assert.equal(resolveAgency('DOD').code, '097');
  assert.equal(resolveAgency('hhs').name, 'Department of Health and Human Services');
  assert.equal(resolveAgency('080').abbreviation, 'NASA');
  assert.equal(resolveAgency('Department of Energy').code, '089');
  assert.equal(resolveAgency('Custom Federal Commission').name, 'Custom Federal Commission');
  assert.throws(() => resolveAgency('   '), InputError);
});

test('formatUsd formats billions, millions, thousands, and null safely', () => {
  assert.equal(formatUsd(2243442090821.89), '$2.24T');
  assert.equal(formatUsd(51269205263.03), '$51.27B');
  assert.equal(formatUsd(12500000), '$12.50M');
  assert.equal(formatUsd(4500), '$4.5K');
  assert.equal(formatUsd(null), 'N/A');
});

test('usaspendingSearchAwards sends POST filters and normalizes results', async () => {
  const seen = [];
  const mockFetch = async (url, opts) => {
    seen.push({ url, opts, body: JSON.parse(opts.body) });
    return JSON.stringify({
      page_metadata: { page: 1, hasNext: true },
      results: [
        {
          'Award ID': 'HT940216C0001',
          'Recipient Name': 'HUMANA GOVERNMENT BUSINESS INC',
          'Award Amount': 51269205263.03,
          'Start Date': '2016-08-01',
          'End Date': '2025-12-31',
          'Awarding Agency': 'Department of Defense',
          'Awarding Sub Agency': 'Defense Health Agency',
          'Place of Performance State Code': 'KY',
          Description: 'TRICARE East Region Support',
          generated_internal_id: 'CONT_AWD_HT940216C0001_9700_-NONE-_-NONE-',
        },
      ],
    });
  };

  const out = await usaspendingSearchAwards(mockFetch, {
    award_category: 'contracts',
    agency: 'DOD',
    keywords: ['TRICARE'],
    naics_codes: ['524114'],
    state_code: 'ky',
    min_amount: 1000000,
    start_date: '2025-10-01',
    end_date: '2026-12-01',
    limit: 5,
  });

  assert.equal(seen.length, 1);
  assert.equal(seen[0].opts.method, 'POST');
  assert.match(seen[0].url, /\/search\/spending_by_award\/$/);
  assert.deepEqual(seen[0].body.filters.award_type_codes, ['A', 'B', 'C', 'D']);
  assert.equal(seen[0].body.filters.agencies[0].name, 'Department of Defense');
  assert.deepEqual(seen[0].body.filters.naics_codes, { require: ['524114'] });
  assert.equal(seen[0].body.filters.place_of_performance_locations[0].state, 'KY');
  assert.equal(out.results.length, 1);
  assert.equal(out.results[0].generated_unique_award_id, 'CONT_AWD_HT940216C0001_9700_-NONE-_-NONE-');
  assert.match(out.summary, /HUMANA GOVERNMENT BUSINESS INC/);
});

test('usaspendingSearchAwards rejects invalid dates and invalid state/NAICS', async () => {
  const noop = async () => '{}';
  await assert.rejects(usaspendingSearchAwards(noop, { start_date: '2026-9-1' }), InputError);
  await assert.rejects(usaspendingSearchAwards(noop, { start_date: '2026-12-01', end_date: '2026-01-01' }), InputError);
  await assert.rejects(usaspendingSearchAwards(noop, { state_code: 'VIRGINIA' }), InputError);
  await assert.rejects(usaspendingSearchAwards(noop, { naics_codes: ['ABC'] }), InputError);
  await assert.rejects(usaspendingSearchAwards(noop, { min_amount: 500, max_amount: 100 }), InputError);
});

test('usaspendingAwardDetail returns structured contract metadata', async () => {
  const seen = [];
  const mockFetch = async (url, opts) => {
    seen.push({ url, opts });
    return JSON.stringify({
      generated_unique_award_id: 'CONT_AWD_HT940216C0001_9700_-NONE-_-NONE-',
      piid: 'HT940216C0001',
      category: 'contract',
      type: 'D',
      type_description: 'DEFINITIVE CONTRACT',
      description: 'Managed care support',
      total_obligation: 51269205263.03,
      base_and_all_options: 56620536577.19,
      date_signed: '2016-07-29',
      period_of_performance: { start_date: '2016-08-01', end_date: '2025-12-31' },
      recipient: {
        recipient_name: 'HUMANA GOVERNMENT BUSINESS INC',
        recipient_uei: 'ZE6ZM6NKSV43',
        business_categories: ['Corporate Entity Not Tax Exempt'],
        location: { city_name: 'LOUISVILLE', state_code: 'KY', country_name: 'UNITED STATES' },
      },
      awarding_agency: {
        toptier_agency: { name: 'Department of Defense', abbreviation: 'DOD', code: '097' },
        subtier_agency: { name: 'Defense Health Agency' },
      },
      latest_transaction_contract_data: {
        naics: '524114',
        naics_description: 'DIRECT HEALTH AND MEDICAL INSURANCE CARRIERS',
        extent_competed_description: 'FULL AND OPEN COMPETITION',
      },
    });
  };

  const out = await usaspendingAwardDetail(mockFetch, {
    award_id: 'CONT_AWD_HT940216C0001_9700_-NONE-_-NONE-',
  });

  assert.equal(seen[0].opts.method, 'GET');
  assert.equal(out.award.piid, 'HT940216C0001');
  assert.equal(out.award.recipient.uei, 'ZE6ZM6NKSV43');
  assert.equal(out.award.contract_metadata.naics, '524114');
  assert.match(out.summary, /\$51\.27B/);
});

test('usaspendingAgencySpending lists top agencies when agency is omitted and profiles one agency when given', async () => {
  const mockFetch = async (url) => {
    if (url.includes('/references/toptier_agencies/')) {
      return JSON.stringify({
        results: [
          {
            toptier_code: '075',
            abbreviation: 'HHS',
            agency_name: 'Department of Health and Human Services',
            active_fy: '2026',
            active_fq: '4',
            budget_authority_amount: 3524332883053.65,
            obligated_amount: 3178504574728.37,
            outlay_amount: 2954915382244.14,
            percentage_of_total_budget_authority: 0.24919,
            agency_slug: 'department-of-health-and-human-services',
          },
        ],
      });
    }
    if (url.includes('/budgetary_resources/')) {
      return JSON.stringify({
        toptier_code: '097',
        agency_data_by_year: [
          {
            fiscal_year: 2026,
            agency_budgetary_resources: 2243442090821.89,
            agency_total_obligated: 1642272458844.19,
            agency_total_outlayed: 1417815285566.72,
            total_budgetary_resources: 14142952299307.62,
          },
        ],
      });
    }
    if (url.includes('/awards/?fiscal_year=')) {
      return JSON.stringify({
        fiscal_year: 2026,
        transaction_count: 3493446,
        obligations: 451919701327.61,
        latest_action_date: '2026-09-30T00:00:00',
      });
    }
    return JSON.stringify({
      fiscal_year: 2026,
      toptier_code: '097',
      name: 'Department of Defense',
      abbreviation: 'DOD',
      subtier_agency_count: 36,
      website: 'https://www.defense.gov/',
    });
  };

  const list = await usaspendingAgencySpending(mockFetch, { limit: 5 });
  assert.equal(list.mode, 'top_agencies');
  assert.equal(list.agencies[0].abbreviation, 'HHS');
  assert.equal(list.agencies[0].share_of_federal_budget_pct, 24.92);

  const profile = await usaspendingAgencySpending(mockFetch, { agency: 'DOD', fiscal_year: 2026 });
  assert.equal(profile.mode, 'agency_profile');
  assert.equal(profile.agency.toptier_code, '097');
  assert.equal(profile.agency.award_transaction_count_fy, 3493446);
  assert.match(profile.summary, /Department of Defense/);
});

test('usaspendingTopRecipients and usaspendingNaicsSpending return ranked lists', async () => {
  const mockFetch = async (url) => {
    if (url.includes('/recipient/')) {
      return JSON.stringify({
        page_metadata: { page: 1, hasNext: true },
        results: [
          {
            name: 'LOCKHEED MARTIN CORPORATION',
            uei: 'XFJMYSYFJEK4',
            code: '794571448',
            recipient_id: '779b3e3e-364f-7cbc-28a4-a2b4484b86f4-C',
            amount: 18721485630.45,
          },
        ],
      });
    }
    return JSON.stringify({
      page_metadata: { page: 1, hasNext: true },
      results: [
        {
          code: '336411',
          name: 'Aircraft Manufacturing',
          amount: 55277815043.06,
        },
      ],
    });
  };

  const rec = await usaspendingTopRecipients(mockFetch, { agency: 'DOD', start_date: '2025-10-01', end_date: '2026-12-01' });
  assert.equal(rec.results[0].rank, 1);
  assert.equal(rec.results[0].recipient_name, 'LOCKHEED MARTIN CORPORATION');
  assert.match(rec.summary, /LOCKHEED MARTIN CORPORATION/);

  const naics = await usaspendingNaicsSpending(mockFetch, { agency: 'DOD', start_date: '2025-10-01', end_date: '2026-12-01' });
  assert.equal(naics.results[0].naics_code, '336411');
  assert.match(naics.summary, /336411/);
});
