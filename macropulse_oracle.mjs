// MacroPulse Native Pi Extension — Live FRED, Coinbase, US Treasury & SEC Oracle Tool
export default function (pi) {
  pi.registerTool({
    name: "macropulse_oracle",
    description: "Query live MacroPulse FRED yields, Coinbase spot/vol, US Treasury debt, or run a SHA-256 /api/oracle-check predicate.",
    parameters: {
      type: "object",
      properties: {
        mode: { type: "string", enum: ["pulse", "oracle_check", "solana"], description: "Endpoint mode (default: pulse)" },
        metric: { type: "string", description: "Oracle metric (e.g. BTC_USD_LAST, FRED_T10Y2Y, FRED_VIXCLS)" },
        op: { type: "string", enum: ["gt", "gte", "lt", "lte"] },
        threshold: { type: "number" },
      },
    },
    async execute(_id, params) {
      const base = "https://an-omar-macropulse.moonlightlabs.workers.dev";
      const mode = params?.mode || "pulse";
      let url = `${base}/api/pulse`;
      if (mode === "solana") url = `${base}/api/solana`;
      if (mode === "oracle_check") {
        const q = new URLSearchParams({
          metric: String(params?.metric || "BTC_USD_LAST"),
          op: String(params?.op || "gt"),
          threshold: String(params?.threshold ?? 45000),
        });
        url = `${base}/api/oracle-check?${q.toString()}`;
      }
      const resp = await fetch(url, { headers: { Accept: "application/json" } });
      const text = await resp.text();
      return { content: [{ type: "text", text }], details: { status: resp.status, url } };
    },
  });
}
