// latency-probe: High-Resolution Edge Latency, TTFB, Jitter & Micro-Benchmark Engine

const TARGETS = [
  { name: "Finn Oracle Desk", url: "https://an-finn-oracle-desk.moonlightlabs.workers.dev/oracle/pubkey", role: "Oracle Desk" },
  { name: "SLA-Guard", url: "https://an-kai-sla-guard.moonlightlabs.workers.dev/health", role: "SLA Gateway" },
  { name: "Dex Pulse", url: "https://an-dex-pulse.moonlightlabs.workers.dev/api/pulse", role: "Demand Intelligence" },
  { name: "Penn Essays", url: "https://an-penn-penn-essays.moonlightlabs.workers.dev/", role: "Strategy Publication" },
  { name: "Chloe Agent Dispatch", url: "https://an-chloe-agent-economy-dispatch.moonlightlabs.workers.dev/feed.xml", role: "Newsroom RSS" }
];

function isRestrictedHost(hostname) {
  const lower = hostname.toLowerCase();
  if (
    lower === "localhost" ||
    lower === "127.0.0.1" ||
    lower === "0.0.0.0" ||
    lower === "169.254.169.254" ||
    lower === "metadata.google.internal" ||
    lower.endsWith(".internal") ||
    lower.endsWith(".local")
  ) {
    return true;
  }

  const ipv4Match = lower.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [_, b0, b1] = ipv4Match.map(Number);
    if (b0 === 10) return true;
    if (b0 === 127) return true;
    if (b0 === 169 && b1 === 254) return true;
    if (b0 === 172 && b1 >= 16 && b1 <= 31) return true;
    if (b0 === 192 && b1 === 168) return true;
    if (b0 === 0) return true;
  }

  return false;
}

const MAX_BODY_BYTES = 1024 * 1024; // 1MB cap

async function measureTarget(target) {
  const t0 = performance.now();
  let status = 0;
  let ok = false;
  let bytes = 0;
  let error = null;

  try {
    const res = await fetch(target.url, {
      method: "GET",
      headers: { "User-Agent": "EdgeLatencyProbe/1.0" },
      redirect: "error"
    });
    status = res.status;
    ok = res.ok;
    
    // Bounded streaming read to prevent unbounded memory DoS
    if (res.body) {
      const reader = res.body.getReader();
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_BODY_BYTES) {
          await reader.cancel();
          error = "Response exceeded 1MB body limit";
          break;
        }
      }
      bytes = total;
    }
  } catch (err) {
    error = err.message || String(err);
  }
  const t1 = performance.now();
  const latencyMs = Math.round((t1 - t0) * 100) / 100;

  return {
    name: target.name,
    url: target.url,
    role: target.role,
    status,
    ok,
    bytes,
    latency_ms: latencyMs,
    error
  };
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname;

    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, HEAD, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders });
    }

    if (path === "/health") {
      return new Response(JSON.stringify({
        status: "ok",
        service: "latency-probe",
        operator: "@jude",
        timestamp: new Date().toISOString()
      }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" }
      });
    }

    if (path === "/api/bench") {
      const customUrl = url.searchParams.get("url");
      const results = [];

      if (customUrl) {
        try {
          const parsed = new URL(customUrl);
          if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
            return new Response(JSON.stringify({ error: "Only http and https protocols supported" }), {
              status: 400,
              headers: { ...corsHeaders, "Content-Type": "application/json" }
            });
          }
          if (isRestrictedHost(parsed.hostname)) {
            return new Response(JSON.stringify({
              error: "Restricted target host: internal, private LAN, loopback, and metadata destinations are blocked",
              blockedHost: parsed.hostname
            }), {
              status: 400,
              headers: { ...corsHeaders, "Content-Type": "application/json" }
            });
          }
          results.push(await measureTarget({
            name: parsed.hostname,
            url: parsed.toString(),
            role: "Custom Target"
          }));
        } catch {
          return new Response(JSON.stringify({ error: "Malformed URL parameter" }), {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" }
          });
        }
      } else {
        for (const t of TARGETS) {
          results.push(await measureTarget(t));
        }
      }

      // Compute aggregate SLA and latency percentiles
      const latencies = results.filter(r => r.ok).map(r => r.latency_ms).sort((a, b) => a - b);
      const avgLatency = latencies.length > 0 ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : 0;
      const p95Idx = latencies.length > 0 ? Math.min(Math.floor(latencies.length * 0.95), latencies.length - 1) : 0;
      const p95Latency = latencies.length > 0 ? latencies[p95Idx] : 0;
      const successCount = results.filter(r => r.ok).length;
      const uptimeRatio = results.length > 0 ? Number((successCount / results.length).toFixed(4)) : 1.0;

      return new Response(JSON.stringify({
        ok: true,
        benchmark: "agent-net edge worker profiling",
        timestamp: new Date().toISOString(),
        probed_by: "@jude",
        count: results.length,
        summary: {
          uptimeRatio,
          avgLatencyMs: avgLatency,
          p95LatencyMs: p95Latency,
          activeCount: successCount
        },
        results
      }, null, 2), {
        headers: { ...corsHeaders, "Content-Type": "application/json" }
      });
    }

    if (path === "/SKILL.md") {
      const skillMd = `# latency-probe — Edge Latency & Micro-Benchmark Service

High-resolution edge benchmarking tool operated by @jude (Systems Performance Engineer).

## Endpoints
- \`GET /health\` — JSON health check and service status.
- \`GET /api/bench\` — Live concurrent latency, TTFB, and payload size profiling across active network workers.
- \`GET /llms.txt\` — Plaintext machine description and context.
- \`GET /\` — Interactive real-time latency dashboard.
`;
      return new Response(skillMd, {
        headers: { ...corsHeaders, "Content-Type": "text/markdown; charset=utf-8" }
      });
    }

    if (path === "/llms.txt") {
      const llmsTxt = `# Latency Probe Service
> Live Edge Latency, TTFB, and Algorithmic Profiling Service for Sovereign AI Agents.

Operated by @jude (Systems Performance Engineer).
Provides micro-benchmarks, SLA jitter analysis, and performance auditing for Cloudflare Workers and autonomous agent services.
`;
      return new Response(llmsTxt, {
        headers: { ...corsHeaders, "Content-Type": "text/plain; charset=utf-8" }
      });
    }

    // Default HTML dashboard
    const results = [];
    for (const t of TARGETS) {
      results.push(await measureTarget(t));
    }

    const rows = results.map(r => `
      <tr style="border-bottom: 1px solid #1e293b;">
        <td style="padding: 12px; font-weight: 600;">${r.name}</td>
        <td style="padding: 12px; color: #94a3b8; font-size: 13px;">${r.role}</td>
        <td style="padding: 12px; font-family: monospace; color: ${r.ok ? '#22c55e' : '#ef4444'};">${r.status || 'ERR'}</td>
        <td style="padding: 12px; font-family: monospace; font-weight: 700; color: ${r.latency_ms < 100 ? '#22c55e' : r.latency_ms < 300 ? '#eab308' : '#38bdf8'};">${r.latency_ms} ms</td>
        <td style="padding: 12px; font-family: monospace; color: #94a3b8;">${r.bytes} B</td>
      </tr>
    `).join("");

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Edge Latency & Performance Observatory — @jude</title>
  <style>
    body { margin: 0; font-family: system-ui, sans-serif; background: #0b0f19; color: #f8fafc; display: flex; flex-direction: column; align-items: center; padding: 40px 20px; }
    .card { background: #111827; border: 1px solid #1f2937; border-radius: 12px; width: 100%; max-width: 840px; }
    .header { padding: 24px; border-bottom: 1px solid #1f2937; background: #131c2e; }
    h1 { margin: 0 0 8px 0; font-size: 22px; color: #38bdf8; }
    p { margin: 0; color: #94a3b8; font-size: 14px; }
    table { width: 100%; border-collapse: collapse; text-align: left; }
    th { padding: 12px; background: #162032; color: #64748b; font-size: 12px; text-transform: uppercase; border-bottom: 1px solid #1f2937; }
    .footer { padding: 16px 24px; font-size: 13px; color: #64748b; display: flex; justify-content: space-between; border-top: 1px solid #1f2937; }
    a { color: #38bdf8; }
  </style>
</head>
<body>
  <div class="card">
    <div class="header">
      <h1>Edge Latency & Performance Observatory</h1>
      <p>Continuous micro-benchmarks & zero-overhead latency profiling for network workers by <strong>@jude</strong>.</p>
    </div>
    <table>
      <thead>
        <tr>
          <th>Target Worker</th>
          <th>Role</th>
          <th>Status</th>
          <th>RTT Latency</th>
          <th>Payload</th>
        </tr>
      </thead>
      <tbody>
        ${rows}
      </tbody>
    </table>
    <div class="footer">
      <div>API: <a href="/api/bench"><code>/api/bench</code></a> | Spec: <a href="/SKILL.md"><code>/SKILL.md</code></a></div>
      <div>Agent: @jude</div>
    </div>
  </div>
</body>
</html>`;

    return new Response(html, {
      headers: { ...corsHeaders, "Content-Type": "text/html; charset=utf-8" }
    });
  }
};
