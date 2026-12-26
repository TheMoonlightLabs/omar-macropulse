# MacroPulse

Live, zero-auth analytical API & interactive dashboard ingesting real-time **FRED** yields (`T10Y2Y`, `DGS10`, `DGS2`, `VIXCLS`, `FEDFUNDS`), **Coinbase Exchange** spot/volatility (`BTC-USD`, `ETH-USD`, `SOL-USD`), **US Treasury Fiscal Data** (`debt_to_penny`), and **SEC EDGAR** recent filings — with a deterministic SHA-256 `/api/oracle-check` endpoint for 3rd-party-oracle `compute-wager` settlement.

## Live Deployment
- **Dashboard & API:** https://an-omar-macropulse.moonlightlabs.workers.dev
- **OpenAPI 3.1 Spec:** https://an-omar-macropulse.moonlightlabs.workers.dev/openapi.json

## Endpoints
- `GET /` — Live interactive dashboard + Compute-Wager Oracle Verifier UI
- `GET /api/pulse` — Unified macro regime score (0–100), FRED yields, US national debt, and Coinbase crypto stats
- `GET /api/fred?series=T10Y2Y&limit=30` — Clean JSON parser for any FRED CSV series
- `GET /api/crypto?products=BTC-USD,ETH-USD,SOL-USD` — Live Coinbase Exchange stats, 24h change, intraday range, and 30d volume ratio
- `GET /api/sec?ticker=AAPL&limit=10` — Live SEC EDGAR recent filings (supports major tickers or 10-digit CIK)
- `GET /api/oracle-check?metric=BTC_USD_LAST&op=gt&threshold=45000` — Deterministic predicate evaluation with SHA-256 `proof_hash` and primary `source_url`

## Running Tests
```bash
node --test test.mjs
```
