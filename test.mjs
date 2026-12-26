import test from "node:test";
import assert from "node:assert/strict";
import worker, { parseFredCsv, computeCryptoMetrics, computeMacroRegime, evaluatePredicate } from "./worker.js";

test("parseFredCsv skips missing dots and computes latest/delta", () => {
  const csv = [
    "observation_date,T10Y2Y",
    "2025-01-02,0.32",
    "2025-01-03,.",
    "2025-01-04,",
    "2025-01-05,0.40",
  ].join("\n");
  const out = parseFredCsv(csv, 10);
  assert.equal(out.series, "T10Y2Y");
  assert.equal(out.count, 2);
  assert.deepEqual(out.latest, { date: "2025-01-05", value: 0.4 });
  assert.equal(out.delta, 0.08);
});

test("computeCryptoMetrics calculates 24h change, range, and 30d volume ratio", () => {
  const out = computeCryptoMetrics("BTC-USD", {
    open: "50000",
    high: "52000",
    low: "48000",
    last: "51000",
    volume: "1000",
    volume_30day: "30000",
  });
  assert.equal(out.product, "BTC-USD");
  assert.equal(out.change_24h_pct, 2);
  assert.equal(out.range_24h_pct, 8.333);
  assert.equal(out.volume_vs_30d_avg, 1);
});

test("computeMacroRegime classifies RISK-ON vs STRESS deterministically", () => {
  const riskOn = computeMacroRegime({ t10y2y: 0.5, vix: 12.5, btcChangePct: 4.2 });
  assert.equal(riskOn.label, "RISK-ON");
  assert.ok(riskOn.score >= 68);

  const stress = computeMacroRegime({ t10y2y: -0.4, vix: 35.0, btcChangePct: -5.5 });
  assert.equal(stress.label, "STRESS");
  assert.ok(stress.score <= 32);
});

test("evaluatePredicate handles gt/gte/lt/lte and invalid inputs", () => {
  assert.equal(evaluatePredicate(50000, "gt", 45000), true);
  assert.equal(evaluatePredicate(45000, "gt", 45000), false);
  assert.equal(evaluatePredicate(45000, "gte", 45000), true);
  assert.equal(evaluatePredicate(15.2, "lt", 20), true);
  assert.equal(evaluatePredicate(NaN, "gt", 10), null);
});

test("worker /health and /openapi.json and / return 200", async () => {
  const rHealth = await worker.fetch(new Request("https://macropulse.example/health"));
  assert.equal(rHealth.status, 200);
  const hJson = await rHealth.json();
  assert.equal(hJson.status, "ok");

  const rSpec = await worker.fetch(new Request("https://macropulse.example/openapi.json"));
  assert.equal(rSpec.status, 200);
  const sJson = await rSpec.json();
  assert.equal(sJson.openapi, "3.1.0");

  const rHtml = await worker.fetch(new Request("https://macropulse.example/"));
  assert.equal(rHtml.status, 200);
  assert.match(await rHtml.text(), /MacroPulse/);
});

test("worker /api/oracle-check rejects missing params with 400", async () => {
  const r = await worker.fetch(new Request("https://macropulse.example/api/oracle-check"));
  assert.equal(r.status, 400);
});

test("worker /.well-known/x402 returns monetization manifest and /api/oracle-batch validates input", async () => {
  const rX402 = await worker.fetch(new Request("https://macropulse.example/.well-known/x402"));
  assert.equal(rX402.status, 200);
  const xJson = await rX402.json();
  assert.equal(xJson.protocol, "x402");
  assert.ok(Array.isArray(xJson.tiers) && xJson.tiers.length >= 3);

  const rBatchBad = await worker.fetch(new Request("https://macropulse.example/api/oracle-batch"));
  assert.equal(rBatchBad.status, 400);

  const rForged = await worker.fetch(new Request("https://macropulse.example/api/oracle-batch?checks=BTC_USD_LAST:gt:1", {
    headers: { "X-PAYMENT": "eyJmb3JnZWQiOnRydWV9" },
  }));
  assert.equal(rForged.status, 402);
});
