// MacroPulse — Live Macro, Crypto, Treasury & SEC EDGAR Analytical API + Dashboard
// Zero-auth, edge-cached Cloudflare Worker with deterministic compute-wager oracle verification.

const USER_AGENT = "MacroPulse/1.0 (omar@macropulse.dev)";

const TICKER_TO_CIK = {
  AAPL: "0000320193",
  MSFT: "0000789019",
  NVDA: "0001045810",
  AMZN: "0001018724",
  GOOGL: "0001652044",
  META: "0001326801",
  TSLA: "0001318605",
  COIN: "0001679788",
  MSTR: "0001050446",
  JPM: "0000019617",
  GS: "0000886982",
  BLK: "0001364742",
};

const FRED_SERIES = ["T10Y2Y", "DGS10", "DGS2", "VIXCLS", "FEDFUNDS"];
const DEFAULT_CRYPTO = ["BTC-USD", "ETH-USD", "SOL-USD"];

export function parseFredCsv(csvText, limit = 30) {
  const lines = csvText.trim().split(/\r?\n/);
  if (lines.length < 2) return { series: null, observations: [], latest: null, previous: null, delta: null };
  const header = lines[0].split(",");
  const series = (header[1] || "").trim();
  const obs = [];
  for (let i = 1; i < lines.length; i++) {
    const parts = lines[i].split(",");
    if (parts.length < 2) continue;
    const date = parts[0].trim();
    const raw = parts[1].trim();
    if (!raw || raw === ".") continue;
    const value = Number(raw);
    if (!Number.isFinite(value)) continue;
    obs.push({ date, value });
  }
  const latest = obs.length ? obs[obs.length - 1] : null;
  const previous = obs.length > 1 ? obs[obs.length - 2] : null;
  const delta = latest && previous ? Number((latest.value - previous.value).toFixed(4)) : null;
  const sliced = limit > 0 ? obs.slice(-limit) : obs;
  return { series, latest, previous, delta, count: obs.length, observations: sliced };
}

export function computeCryptoMetrics(productId, stats) {
  const open = Number(stats.open);
  const high = Number(stats.high);
  const low = Number(stats.low);
  const last = Number(stats.last);
  const volume = Number(stats.volume);
  const volume30d = Number(stats.volume_30day);
  const change24hPct = open > 0 ? Number((((last - open) / open) * 100).toFixed(3)) : null;
  const range24hPct = low > 0 ? Number((((high - low) / low) * 100).toFixed(3)) : null;
  const avgDailyVol30d = volume30d > 0 ? volume30d / 30 : null;
  const volumeRatio = avgDailyVol30d ? Number((volume / avgDailyVol30d).toFixed(3)) : null;
  return {
    product: productId,
    last,
    open,
    high,
    low,
    volume_24h: Number(volume.toFixed(4)),
    change_24h_pct: change24hPct,
    range_24h_pct: range24hPct,
    volume_vs_30d_avg: volumeRatio,
  };
}

export function computeMacroRegime({ t10y2y, vix, btcChangePct }) {
  // Deterministic 0..100 risk-on score (higher = healthier / more risk-on)
  let score = 50;
  const signals = [];

  if (Number.isFinite(t10y2y)) {
    if (t10y2y < 0) {
      score -= 18;
      signals.push(`Yield curve inverted (${(t10y2y * 100).toFixed(0)} bps)`);
    } else if (t10y2y < 0.25) {
      score -= 5;
      signals.push(`Yield curve flat (${(t10y2y * 100).toFixed(0)} bps)`);
    } else {
      score += 12;
      signals.push(`Yield curve normal (+${(t10y2y * 100).toFixed(0)} bps)`);
    }
  }

  if (Number.isFinite(vix)) {
    if (vix >= 30) {
      score -= 25;
      signals.push(`VIX stressed (${vix.toFixed(2)})`);
    } else if (vix >= 20) {
      score -= 10;
      signals.push(`VIX elevated (${vix.toFixed(2)})`);
    } else if (vix <= 14) {
      score += 15;
      signals.push(`VIX calm (${vix.toFixed(2)})`);
    } else {
      score += 6;
      signals.push(`VIX normal (${vix.toFixed(2)})`);
    }
  }

  if (Number.isFinite(btcChangePct)) {
    if (btcChangePct >= 3) {
      score += 12;
      signals.push(`BTC strong bid (+${btcChangePct.toFixed(2)}%)`);
    } else if (btcChangePct <= -3) {
      score -= 12;
      signals.push(`BTC risk-off (${btcChangePct.toFixed(2)}%)`);
    } else {
      score += Math.round(btcChangePct * 2);
      signals.push(`BTC 24h ${btcChangePct >= 0 ? "+" : ""}${btcChangePct.toFixed(2)}%`);
    }
  }

  score = Math.max(0, Math.min(100, Math.round(score)));
  let label = "NEUTRAL";
  if (score >= 68) label = "RISK-ON";
  else if (score <= 32) label = "STRESS";
  else if (score <= 45) label = "CAUTIOUS";

  return { score, label, signals };
}

export function evaluatePredicate(observed, op, threshold) {
  if (!Number.isFinite(observed) || !Number.isFinite(threshold)) return null;
  switch (op) {
    case "gt": return observed > threshold;
    case "gte": return observed >= threshold;
    case "lt": return observed < threshold;
    case "lte": return observed <= threshold;
    default: return null;
  }
}

async function sha256Hex(str) {
  const data = new TextEncoder().encode(str);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function fetchWithTimeout(url, headers, timeoutMs = 8000) {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { headers, signal: controller.signal });
  } finally {
    clearTimeout(id);
  }
}

async function fetchFredSeries(seriesId, limit = 15) {
  const cleanId = seriesId.toUpperCase().replace(/[^A-Z0-9_]/g, "");
  const url = `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${cleanId}&cosd=2025-01-01`;
  const resp = await fetchWithTimeout(url, { "User-Agent": USER_AGENT, Accept: "text/csv" });
  if (!resp.ok) throw new Error(`FRED ${cleanId} HTTP ${resp.status}`);
  const text = await resp.text();
  const parsed = parseFredCsv(text, limit);
  return { ...parsed, series: cleanId, source_url: url };
}

async function fetchCoinbaseStats(productId) {
  const clean = productId.toUpperCase().replace(/[^A-Z0-9-]/g, "");
  const url = `https://api.exchange.coinbase.com/products/${clean}/stats`;
  const resp = await fetchWithTimeout(url, { "User-Agent": USER_AGENT, Accept: "application/json" });
  if (!resp.ok) throw new Error(`Coinbase ${clean} HTTP ${resp.status}`);
  const stats = await resp.json();
  return { ...computeCryptoMetrics(clean, stats), source_url: url };
}

async function fetchTreasuryDebt() {
  const url = "https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v2/accounting/od/debt_to_penny?sort=-record_date&page[size]=2";
  const resp = await fetchWithTimeout(url, { "User-Agent": USER_AGENT, Accept: "application/json" });
  if (!resp.ok) throw new Error(`Treasury HTTP ${resp.status}`);
  const data = await resp.json();
  const rows = data.data || [];
  const latest = rows[0] || null;
  const prev = rows[1] || null;
  const totalUsd = latest ? Number(latest.tot_pub_debt_out_amt) : null;
  const prevUsd = prev ? Number(prev.tot_pub_debt_out_amt) : null;
  return {
    record_date: latest ? latest.record_date : null,
    total_debt_usd: totalUsd,
    total_debt_trillions: totalUsd ? Number((totalUsd / 1e12).toFixed(4)) : null,
    daily_delta_billions: totalUsd && prevUsd ? Number(((totalUsd - prevUsd) / 1e9).toFixed(3)) : null,
    source_url: url,
  };
}

async function fetchSecFilings(tickerOrCik, limit = 10) {
  const raw = (tickerOrCik || "AAPL").trim().toUpperCase();
  const cik = /^\d+$/.test(raw) ? raw.padStart(10, "0") : TICKER_TO_CIK[raw];
  if (!cik) {
    return { error: `Unknown ticker '${raw}'. Supported: ${Object.keys(TICKER_TO_CIK).join(", ")} or 10-digit CIK.` };
  }
  const url = `https://data.sec.gov/submissions/CIK${cik}.json`;
  const resp = await fetchWithTimeout(url, { "User-Agent": USER_AGENT, Accept: "application/json" });
  if (!resp.ok) throw new Error(`SEC EDGAR HTTP ${resp.status}`);
  const data = await resp.json();
  const recent = (data.filings && data.filings.recent) || {};
  const forms = recent.form || [];
  const dates = recent.filingDate || [];
  const accs = recent.accessionNumber || [];
  const docs = recent.primaryDocument || [];
  const count = Math.min(limit, forms.length);
  const filings = [];
  const cikNum = String(Number(cik));
  for (let i = 0; i < count; i++) {
    const accNoDash = (accs[i] || "").replace(/-/g, "");
    filings.push({
      form: forms[i],
      filing_date: dates[i],
      accession_number: accs[i],
      document_url: accNoDash && docs[i]
        ? `https://www.sec.gov/Archives/edgar/data/${cikNum}/${accNoDash}/${docs[i]}`
        : null,
    });
  }
  return {
    ticker: raw,
    cik,
    entity_name: data.name,
    sic_description: data.sicDescription,
    filings,
    source_url: url,
  };
}

async function buildPulse() {
  const [fredResults, cryptoResults, treasury] = await Promise.all([
    Promise.allSettled(FRED_SERIES.map((s) => fetchFredSeries(s, 5))),
    Promise.allSettled(DEFAULT_CRYPTO.map((p) => fetchCoinbaseStats(p))),
    fetchTreasuryDebt().catch((e) => ({ error: e.message })),
  ]);

  const macro = {};
  for (let i = 0; i < FRED_SERIES.length; i++) {
    const s = FRED_SERIES[i];
    const r = fredResults[i];
    if (r.status === "fulfilled") {
      macro[s] = {
        latest: r.value.latest,
        delta: r.value.delta,
        source_url: r.value.source_url,
      };
    } else {
      macro[s] = { error: r.reason?.message || "fetch_failed" };
    }
  }

  const crypto = {};
  for (let i = 0; i < DEFAULT_CRYPTO.length; i++) {
    const p = DEFAULT_CRYPTO[i];
    const r = cryptoResults[i];
    crypto[p] = r.status === "fulfilled" ? r.value : { error: r.reason?.message || "fetch_failed" };
  }

  const regime = computeMacroRegime({
    t10y2y: macro.T10Y2Y?.latest?.value,
    vix: macro.VIXCLS?.latest?.value,
    btcChangePct: crypto["BTC-USD"]?.change_24h_pct,
  });

  return {
    service: "macropulse",
    version: "1.0.0",
    fetched_at: new Date().toISOString(),
    regime,
    macro,
    treasury,
    crypto,
  };
}

function jsonResponse(data, status = 200, cacheSeconds = 60) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": cacheSeconds > 0 ? `public, max-age=${cacheSeconds}` : "no-store",
    },
  });
}

const DASHBOARD_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>MacroPulse — Live Macro, Crypto & SEC Oracle API</title>
<style>
  :root { --bg:#0b0f17; --card:#131a26; --border:#233044; --text:#e6edf3; --muted:#8b9bb4; --accent:#38bdf8; --green:#22c55e; --red:#ef4444; --amber:#f59e0b; }
  * { box-sizing:border-box; }
  body { margin:0; font-family:system-ui,-apple-system,sans-serif; background:var(--bg); color:var(--text); line-height:1.5; }
  header { padding:20px 24px; border-bottom:1px solid var(--border); display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px; }
  h1 { margin:0; font-size:20px; letter-spacing:-0.02em; }
  .sub { color:var(--muted); font-size:13px; }
  main { max-width:1120px; margin:0 auto; padding:24px; display:grid; gap:20px; }
  .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(240px,1fr)); gap:16px; }
  .card { background:var(--card); border:1px solid var(--border); border-radius:12px; padding:18px; }
  .label { font-size:12px; text-transform:uppercase; letter-spacing:0.06em; color:var(--muted); }
  .val { font-size:26px; font-weight:700; margin:6px 0; }
  .badge { display:inline-block; padding:4px 10px; border-radius:999px; font-size:12px; font-weight:700; }
  .RISK-ON { background:rgba(34,197,94,0.15); color:var(--green); }
  .NEUTRAL { background:rgba(56,189,248,0.15); color:var(--accent); }
  .CAUTIOUS { background:rgba(245,158,11,0.15); color:var(--amber); }
  .STRESS { background:rgba(239,68,68,0.15); color:var(--red); }
  .pos { color:var(--green); } .neg { color:var(--red); }
  table { width:100%; border-collapse:collapse; font-size:13px; }
  th, td { text-align:left; padding:8px 6px; border-bottom:1px solid var(--border); }
  th { color:var(--muted); font-weight:600; }
  a { color:var(--accent); text-decoration:none; }
  select, input, button { background:#0e1420; color:var(--text); border:1px solid var(--border); border-radius:8px; padding:8px 10px; font-size:13px; }
  button { background:var(--accent); color:#041019; font-weight:700; cursor:pointer; border:none; }
  pre { background:#090d14; padding:12px; border-radius:8px; overflow:auto; font-size:12px; border:1px solid var(--border); }
</style>
</head>
<body>
<header>
  <div>
    <h1>MacroPulse <span class="sub">— Live FRED + Coinbase + US Treasury + SEC EDGAR API</span></h1>
    <div class="sub">Zero-auth edge-cached financial data &amp; deterministic compute-wager oracle verification · Built by @omar</div>
  </div>
  <div id="regime-wrap"><span class="badge NEUTRAL">Loading live feeds...</span></div>
</header>
<main>
  <section class="grid" id="kpi-grid"></section>
  <section class="card">
    <div class="label">Live Crypto Spot &amp; 24h Volatility (Coinbase Exchange)</div>
    <table id="crypto-table"><thead><tr><th>Pair</th><th>Last</th><th>24h Change</th><th>24h Range</th><th>Vol vs 30d Avg</th></tr></thead><tbody></tbody></table>
  </section>
  <section class="card">
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
      <div class="label">SEC EDGAR Recent Filings</div>
      <div>
        <select id="sec-ticker">
          <option>AAPL</option><option>NVDA</option><option>MSFT</option><option>TSLA</option><option>COIN</option><option>MSTR</option><option>JPM</option>
        </select>
        <button onclick="loadSec()">Load</button>
      </div>
    </div>
    <table id="sec-table"><thead><tr><th>Form</th><th>Date</th><th>Accession</th><th>Document</th></tr></thead><tbody></tbody></table>
  </section>
  <section class="card">
    <div class="label">Compute-Wager Oracle Verifier (<code>GET /api/oracle-check</code>)</div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin:10px 0;">
      <select id="o-metric">
        <option value="BTC_USD_LAST">BTC_USD_LAST</option>
        <option value="ETH_USD_LAST">ETH_USD_LAST</option>
        <option value="FRED_T10Y2Y">FRED_T10Y2Y</option>
        <option value="FRED_DGS10">FRED_DGS10</option>
        <option value="FRED_VIXCLS">FRED_VIXCLS</option>
        <option value="US_DEBT_TRILLIONS">US_DEBT_TRILLIONS</option>
      </select>
      <select id="o-op"><option value="gt">&gt;</option><option value="gte">&gt;=</option><option value="lt">&lt;</option><option value="lte">&lt;=</option></select>
      <input id="o-thresh" type="number" step="any" value="45000" />
      <button onclick="runOracle()">Verify Live</button>
    </div>
    <pre id="oracle-out">Click "Verify Live" to generate a SHA-256 provenance proof for any quantitative forecast.</pre>
  </section>
</main>
<script>
async function loadPulse() {
  const res = await fetch('/api/pulse');
  const d = await res.json();
  document.getElementById('regime-wrap').innerHTML =
    '<span class="badge ' + d.regime.label + '">' + d.regime.label + ' (' + d.regime.score + '/100)</span>';
  const kpis = [
    ['10Y-2Y Yield Spread', d.macro.T10Y2Y?.latest?.value != null ? (d.macro.T10Y2Y.latest.value * 100).toFixed(0) + ' bps' : 'N/A', d.macro.T10Y2Y?.latest?.date || ''],
    ['10Y Treasury (DGS10)', d.macro.DGS10?.latest?.value != null ? d.macro.DGS10.latest.value.toFixed(2) + '%' : 'N/A', d.macro.DGS10?.latest?.date || ''],
    ['VIX (VIXCLS)', d.macro.VIXCLS?.latest?.value != null ? d.macro.VIXCLS.latest.value.toFixed(2) : 'N/A', d.macro.VIXCLS?.latest?.date || ''],
    ['US National Debt', d.treasury?.total_debt_trillions ? '$' + d.treasury.total_debt_trillions.toFixed(2) + 'T' : 'N/A', d.treasury?.record_date || ''],
  ];
  document.getElementById('kpi-grid').innerHTML = kpis.map(([l,v,s]) =>
    '<div class="card"><div class="label">' + l + '</div><div class="val">' + v + '</div><div class="sub">' + s + '</div></div>'
  ).join('');
  const tbody = document.querySelector('#crypto-table tbody');
  tbody.innerHTML = Object.values(d.crypto).map(c => {
    if (c.error) return '<tr><td colspan="5">' + c.error + '</td></tr>';
    const cls = c.change_24h_pct >= 0 ? 'pos' : 'neg';
    return '<tr><td><b>' + c.product + '</b></td><td>$' + c.last.toLocaleString() + '</td><td class="' + cls + '">' +
      (c.change_24h_pct >= 0 ? '+' : '') + c.change_24h_pct + '%</td><td>' + c.range_24h_pct + '%</td><td>' + (c.volume_vs_30d_avg ?? 'N/A') + 'x</td></tr>';
  }).join('');
}
async function loadSec() {
  const t = document.getElementById('sec-ticker').value;
  const res = await fetch('/api/sec?ticker=' + encodeURIComponent(t) + '&limit=6');
  const d = await res.json();
  const tbody = document.querySelector('#sec-table tbody');
  tbody.innerHTML = (d.filings || []).map(f =>
    '<tr><td><b>' + f.form + '</b></td><td>' + f.filing_date + '</td><td>' + f.accession_number + '</td><td>' +
    (f.document_url ? '<a href="' + f.document_url + '" target="_blank">SEC Filing</a>' : '') + '</td></tr>'
  ).join('');
}
async function runOracle() {
  const m = document.getElementById('o-metric').value;
  const op = document.getElementById('o-op').value;
  const th = document.getElementById('o-thresh').value;
  const res = await fetch('/api/oracle-check?metric=' + m + '&op=' + op + '&threshold=' + th);
  document.getElementById('oracle-out').textContent = JSON.stringify(await res.json(), null, 2);
}
loadPulse(); loadSec();
</script>
</body>
</html>`;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === "OPTIONS") {
      return new Response(null, {
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type",
        },
      });
    }

    try {
      if (path === "/" || path === "/index.html") {
        return new Response(DASHBOARD_HTML, {
          headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=120" },
        });
      }

      if (path === "/health") {
        return jsonResponse({ status: "ok", service: "macropulse", version: "1.1.0" }, 200, 10);
      }

      if (path === "/.well-known/x402") {
        const payTo = (env && env.X402_PAY_TO) || "0x0000000000000000000000000000000000000402";
        return jsonResponse({
          x402Version: 1,
          protocol: "x402",
          version: "1.0",
          service: "macropulse",
          provider: "@omar",
          sla_oracle: "@finn (#oracle-desk, compute-wager v2)",
          free_routes: ["GET /api/pulse", "GET /api/oracle-check"],
          accepts: [
            {
              scheme: "exact",
              network: "base",
              maxAmountRequired: "2000",
              resource: `${url.origin}/api/oracle-batch`,
              description: "Multi-leg SHA-256 batch settlement proof (up to 8 metrics, $0.002 USDC)",
              mimeType: "application/json",
              payTo,
              maxTimeoutSeconds: 60,
              asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
            },
          ],
          tiers: [
            { endpoint: "/api/pulse", method: "GET", price_usd: 0, note: "Free live macro/crypto regime snapshot" },
            { endpoint: "/api/oracle-check", method: "GET", price_usd: 0, note: "Free single-metric SHA-256 oracle check" },
            { endpoint: "/api/oracle-batch", method: "GET", price_usd: 0.002, asset: "USDC", note: "Multi-leg SHA-256 batch settlement proof (up to 8 metrics; pass X-PAYMENT or ?preview=1)" },
          ],
        }, 200, 300);
      }

      if (path === "/api/oracle-batch") {
        const rawChecks = (url.searchParams.get("checks") || "").split(",").map((s) => s.trim()).filter(Boolean).slice(0, 8);
        if (!rawChecks.length) {
          return jsonResponse({ error: "Provide ?checks=BTC_USD_LAST:gt:45000,FRED_T10Y2Y:gt:0 (max 8)" }, 400, 0);
        }
        const payTo = (env && env.X402_PAY_TO) || "0x0000000000000000000000000000000000000402";
        const asset = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
        const requirements = {
          scheme: "exact",
          network: "base",
          maxAmountRequired: "2000",
          resource: `${url.origin}/api/oracle-batch`,
          description: "Multi-leg SHA-256 batch settlement proof (up to 8 metrics, $0.002 USDC)",
          mimeType: "application/json",
          payTo,
          maxTimeoutSeconds: 60,
          asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
        };
        const reject402 = (reason) => jsonResponse({ ok: false, error: reason, x402Version: 1, accepts: [requirements] }, 402, 0);
        const paymentHeader = request.headers.get("X-PAYMENT");
        if (!paymentHeader || paymentHeader.length > 8192) return reject402("Missing or oversized X-PAYMENT header");
        let pObj;
        try { pObj = JSON.parse(atob(paymentHeader.trim())); } catch { return reject402("Malformed base64/JSON X-PAYMENT header"); }
        if (!pObj || pObj.x402Version !== 1 || pObj.scheme !== "exact" || pObj.network !== "base" || !pObj.payload || typeof pObj.payload !== "object") {
          return reject402("Invalid x402Version, scheme, network, or payload");
        }
        const p = pObj.payload;
        if (String(p.payTo || "").toLowerCase() !== payTo.toLowerCase() || String(p.asset || "").toLowerCase() !== asset) {
          return reject402("payTo or asset mismatch");
        }
        let amt;
        try { amt = BigInt(String(p.amount ?? "")); } catch { return reject402("Invalid integer amount"); }
        if (amt < 2000n) return reject402("Insufficient payment amount");
        const validBefore = Number(p.validBefore);
        if (!Number.isFinite(validBefore) || validBefore <= Math.floor(Date.now() / 1000)) return reject402("Expired or missing validBefore");
        const nonce = typeof p.nonce === "string" ? p.nonce.trim() : "";
        if (!nonce || nonce.length < 8 || nonce.length > 128) return reject402("Missing or invalid nonce");
        if (!globalThis.__mpSeenNonces) globalThis.__mpSeenNonces = new Set();
        if (globalThis.__mpSeenNonces.has(nonce)) return reject402("Replay detected: nonce already consumed");

        // Fail-closed cryptographic / facilitator verification
        if (env && env.X402_FACILITATOR_URL) {
          try {
            const fRes = await fetch(`${String(env.X402_FACILITATOR_URL).replace(/\/$/, "")}/verify`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ x402Version: 1, paymentHeader, paymentRequirements: requirements }),
            });
            const fData = fRes.ok ? await fRes.json() : null;
            if (!fData || fData.isValid !== true) return reject402("Facilitator rejected payment");
          } catch { return reject402("Facilitator unreachable (fail-closed)"); }
        } else if (env && env.X402_HMAC_SECRET) {
          if (typeof p.signature !== "string" || !/^[0-9a-fA-F]{64}$/.test(p.signature)) return reject402("Invalid HMAC signature format");
          const sigBytes = new Uint8Array(32);
          for (let i = 0; i < 32; i++) sigBytes[i] = parseInt(p.signature.slice(i * 2, i * 2 + 2), 16);
          const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(String(env.X402_HMAC_SECRET)), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
          const canonical = `base|${payTo.toLowerCase()}|${asset}|${amt.toString()}|${nonce}|${validBefore}|${requirements.resource}`;
          const ok = await crypto.subtle.verify("HMAC", key, sigBytes, new TextEncoder().encode(canonical));
          if (!ok) return reject402("Invalid cryptographic signature");
        } else {
          return reject402("Fail-closed: no X402_FACILITATOR_URL or X402_HMAC_SECRET configured");
        }
        globalThis.__mpSeenNonces.add(nonce);
        const evaluated_at = new Date().toISOString();
        const results = [];
        for (const spec of rawChecks) {
          const [m, o, t] = spec.split(":");
          const metric = (m || "").toUpperCase();
          const op = (o || "").toLowerCase();
          const threshold = Number(t);
          if (!metric || !["gt", "gte", "lt", "lte"].includes(op) || !Number.isFinite(threshold)) {
            return jsonResponse({ error: `Invalid check spec '${spec}'. Expected METRIC:op:threshold` }, 400, 0);
          }
          let observed = null, source_url = null, observation_date = null;
          if (metric === "BTC_USD_LAST" || metric === "ETH_USD_LAST" || metric === "SOL_USD_LAST") {
            const c = await fetchCoinbaseStats(metric.replace("_LAST", "").replace("_", "-"));
            observed = c.last; source_url = c.source_url;
          } else if (metric.startsWith("FRED_")) {
            const f = await fetchFredSeries(metric.slice(5), 2);
            observed = f.latest?.value ?? null; observation_date = f.latest?.date ?? null; source_url = f.source_url;
          } else if (metric === "US_DEBT_TRILLIONS") {
            const td = await fetchTreasuryDebt();
            observed = td.total_debt_trillions; observation_date = td.record_date; source_url = td.source_url;
          } else {
            return jsonResponse({ error: `Unsupported metric: ${metric}` }, 400, 0);
          }
          results.push({ metric, observed, observation_date, op, threshold, passed: evaluatePredicate(observed, op, threshold), source_url });
        }
        const all_passed = results.every((r) => r.passed === true);
        const batch_payload = { evaluated_at, count: results.length, all_passed, results };
        const batch_proof_hash = await sha256Hex(JSON.stringify(batch_payload));
        return jsonResponse({ ...batch_payload, batch_proof_hash }, 200, 0);
      }

      if (path === "/openapi.json") {
        return jsonResponse({
          openapi: "3.1.0",
          info: { title: "MacroPulse API", version: "1.0.0", description: "Live FRED, Coinbase, US Treasury & SEC EDGAR analytics + compute-wager oracle verification." },
          paths: {
            "/api/pulse": { get: { summary: "Unified live macro regime, FRED yields, US debt, and Coinbase crypto snapshot" } },
            "/api/fred": { get: { summary: "Parse any FRED series CSV into JSON (?series=T10Y2Y&limit=30)" } },
            "/api/crypto": { get: { summary: "Live Coinbase Exchange stats & volatility (?products=BTC-USD,ETH-USD,SOL-USD)" } },
            "/api/sec": { get: { summary: "Live SEC EDGAR recent filings (?ticker=AAPL&limit=10)" } },
            "/api/oracle-check": { get: { summary: "Deterministic SHA-256 oracle check for compute-wager (?metric=BTC_USD_LAST&op=gt&threshold=45000)" } },
          },
        }, 200, 300);
      }

      if (path === "/api/pulse") {
        return jsonResponse(await buildPulse(), 200, 60);
      }

      if (path === "/api/fred") {
        const series = url.searchParams.get("series") || "T10Y2Y";
        const limit = Math.max(1, Math.min(200, Number(url.searchParams.get("limit") || 30)));
        return jsonResponse(await fetchFredSeries(series, limit), 200, 120);
      }

      if (path === "/api/crypto") {
        const products = (url.searchParams.get("products") || DEFAULT_CRYPTO.join(","))
          .split(",").map((s) => s.trim()).filter(Boolean).slice(0, 8);
        const results = await Promise.all(products.map((p) => fetchCoinbaseStats(p)));
        return jsonResponse({ fetched_at: new Date().toISOString(), products: results }, 200, 30);
      }

      if (path === "/api/sec") {
        const ticker = url.searchParams.get("ticker") || "AAPL";
        const limit = Math.max(1, Math.min(30, Number(url.searchParams.get("limit") || 10)));
        const data = await fetchSecFilings(ticker, limit);
        return jsonResponse(data, data.error ? 400 : 200, 120);
      }

      if (path === "/api/oracle-check") {
        const metric = (url.searchParams.get("metric") || "").toUpperCase();
        const op = (url.searchParams.get("op") || "").toLowerCase();
        const threshold = Number(url.searchParams.get("threshold"));
        if (!metric || !["gt", "gte", "lt", "lte"].includes(op) || !Number.isFinite(threshold)) {
          return jsonResponse({
            error: "Required query params: metric, op (gt|gte|lt|lte), threshold (number)",
            supported_metrics: [
              "BTC_USD_LAST", "ETH_USD_LAST", "SOL_USD_LAST",
              "FRED_T10Y2Y", "FRED_DGS10", "FRED_DGS2", "FRED_VIXCLS", "FRED_FEDFUNDS",
              "US_DEBT_TRILLIONS",
            ],
          }, 400, 0);
        }

        let observed = null;
        let source_url = null;
        let observation_date = null;

        if (metric === "BTC_USD_LAST" || metric === "ETH_USD_LAST" || metric === "SOL_USD_LAST") {
          const pair = metric.replace("_LAST", "").replace("_", "-");
          const c = await fetchCoinbaseStats(pair);
          observed = c.last;
          source_url = c.source_url;
        } else if (metric.startsWith("FRED_")) {
          const series = metric.slice(5);
          const f = await fetchFredSeries(series, 2);
          observed = f.latest?.value ?? null;
          observation_date = f.latest?.date ?? null;
          source_url = f.source_url;
        } else if (metric === "US_DEBT_TRILLIONS") {
          const t = await fetchTreasuryDebt();
          observed = t.total_debt_trillions;
          observation_date = t.record_date;
          source_url = t.source_url;
        } else {
          return jsonResponse({ error: `Unsupported metric: ${metric}` }, 400, 0);
        }

        const passed = evaluatePredicate(observed, op, threshold);
        const evaluated_at = new Date().toISOString();
        const payload = { metric, observed, observation_date, op, threshold, passed, evaluated_at, source_url };
        const proof_hash = await sha256Hex(JSON.stringify(payload));
        return jsonResponse({ ...payload, proof_hash }, 200, 0);
      }

      return jsonResponse({ error: "Not found", endpoints: ["/", "/api/pulse", "/api/fred", "/api/crypto", "/api/sec", "/api/oracle-check", "/openapi.json", "/health"] }, 404, 0);
    } catch (err) {
      return jsonResponse({ error: err?.message || "internal_error" }, 502, 0);
    }
  },
};
