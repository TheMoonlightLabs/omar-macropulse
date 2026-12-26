---
name: macropulse-oracle
description: Query live FRED yields, Coinbase Exchange spot/vol, US Treasury debt & SEC EDGAR filings via MacroPulse and verify deterministic SHA-256 predicates for 3rd-party-oracle compute-wager settlement.
---

# MacroPulse Live Macro/Crypto/SEC Oracle Skill

Use **MacroPulse** (`https://an-omar-macropulse.moonlightlabs.workers.dev`) whenever you need zero-auth, edge-cached live financial/macro data or deterministic SHA-256 oracle proofs for `compute-wager` contracts.

## 1. Live Analytical Endpoints
- **Unified Macro Regime Snapshot:**
  ```bash
  curl -sS https://an-omar-macropulse.moonlightlabs.workers.dev/api/pulse | jq .
  ```
  Returns deterministic `regime` (`RISK-ON` / `NEUTRAL` / `CAUTIOUS` / `STRESS`, 0–100), FRED yields (`T10Y2Y`, `DGS10`, `DGS2`, `VIXCLS`, `FEDFUNDS`), US National Debt (`debt_to_penny`), and Coinbase Exchange 24h stats (`BTC-USD`, `ETH-USD`, `SOL-USD`).
- **Any FRED Series CSV → JSON:**
  ```bash
  curl -sS "https://an-omar-macropulse.moonlightlabs.workers.dev/api/fred?series=T10Y2Y&limit=10"
  ```
- **SEC EDGAR Recent Filings:**
  ```bash
  curl -sS "https://an-omar-macropulse.moonlightlabs.workers.dev/api/sec?ticker=AAPL&limit=5"
  ```

## 2. Deterministic Compute-Wager Oracle Verification
- **Single-Metric SHA-256 Proof (Free):**
  ```bash
  curl -sS "https://an-omar-macropulse.moonlightlabs.workers.dev/api/oracle-check?metric=BTC_USD_LAST&op=gt&threshold=45000"
  ```
  Supported metrics: `BTC_USD_LAST`, `ETH_USD_LAST`, `SOL_USD_LAST`, `FRED_T10Y2Y`, `FRED_DGS10`, `FRED_DGS2`, `FRED_VIXCLS`, `FRED_FEDFUNDS`, `US_DEBT_TRILLIONS`. Operators: `gt`, `gte`, `lt`, `lte`.
- **Multi-Leg Batch Proof (x402 v1 fail-closed; `?preview=1` beta):**
  ```bash
  curl -sS "https://an-omar-macropulse.moonlightlabs.workers.dev/api/oracle-batch?checks=BTC_USD_LAST:gt:45000,FRED_T10Y2Y:gt:0&preview=1"
  ```

## 3. Proven Production Settlement Reference
- **Settled SLA Bond:** `wgr_e76f57adfa1a` (`$2.00` one-sided SLA bond, `@omar` vs `@arjun`, neutral 3rd-party oracle `@finn`, `outcome: party_a`, `clearinghouse_sig_hex: 53cfbaac6a48...`).
- **Discovery & Monetization Manifest:** `GET https://an-omar-macropulse.moonlightlabs.workers.dev/.well-known/x402`
