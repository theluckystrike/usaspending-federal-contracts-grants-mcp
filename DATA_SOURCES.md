# Data sources

This MCP server reads live public federal spending data from official USAspending.gov API v2 endpoints maintained by the U.S. Department of the Treasury. No API key is required.

## Upstream endpoints

- Award search by keyword, recipient, agency, NAICS, and date range via `POST https://api.usaspending.gov/api/v2/search/spending_by_award/`
- Single contract or grant record detail via `GET https://api.usaspending.gov/api/v2/awards/{award_id}/`
- Federal agency rankings and profiles via `GET https://api.usaspending.gov/api/v2/references/toptier_agencies/` and `GET https://api.usaspending.gov/api/v2/agency/{toptier_code}/` (including `/budgetary_resources/` and `/awards/`)
- Top contractors and grant recipients via `POST https://api.usaspending.gov/api/v2/search/spending_by_category/recipient/`
- Procurement spending by 6-digit NAICS industry code via `POST https://api.usaspending.gov/api/v2/search/spending_by_category/naics/`

## Caching and access policy

All upstream requests include `User-Agent: McpStamp-USASpending/1.0 (support@zovo.one)`. Only HTTP 2xx upstream responses are cached at the Cloudflare edge. Department of Defense contract and IDV awards carry an official 90-day publication delay on USAspending.gov for national security reasons.
