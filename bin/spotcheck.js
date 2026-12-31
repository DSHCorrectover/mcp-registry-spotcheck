#!/usr/bin/env node
/**
 * @correctover/spotcheck — independent spot-check of MCP registry endpoints.
 *
 *   npx @correctover/spotcheck mcp-registry --batch 50
 *
 * Read-only probes. One initialize handshake per endpoint; no tools are
 * ever invoked. Three verdicts per endpoint:
 *   reachable        — endpoint answers the MCP initialize handshake
 *   anonymous        — handshake succeeds with NO session binding and NO auth
 *                      (the T0 baseline found 36.45% of reachable endpoints
 *                       accept anonymous handshakes, Wilson 34.9-38.0%)
 *   claim-drift      — registry lists a live server, endpoint is not reachable
 *
 * Full-census methodology: DOI 10.5281/zenodo.24618874 (MCP registry census,
 * n=6,923 probed endpoints, 8 batches, claim-drift 465/12.9% Wilson
 * 11.9-14.0%). This CLI is the spot-check instrument, not the census.
 */
'use strict';
const https = require('https');
const http = require('http');
const { URL } = require('url');

const REGISTRY = 'https://registry.modelcontextprotocol.io/v0/servers';
const UA = 'correctover-spotcheck/0.1.0 (+https://github.com/DSHCorrectover/mcp-registry-spotcheck)';

function fetchPage(limit, cursor) {
  return new Promise((resolve, reject) => {
    const u = new URL(REGISTRY);
    u.searchParams.set('limit', String(limit));
    if (cursor) u.searchParams.set('cursor', cursor);
    const mod = u.protocol === 'http:' ? http : https;
    const req = mod.get(u, { headers: { 'User-Agent': UA, Accept: 'application/json' }, timeout: 20000 }, (res) => {
      let b = '';
      res.on('data', (c) => (b += c));
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error('registry HTTP ' + res.statusCode));
        try { const j = JSON.parse(b); resolve({ servers: j.servers || [], next: j.metadata && j.metadata.nextCursor }); }
        catch (e) { reject(e); }
      });
    });
    req.on('timeout', () => { req.destroy(); reject(new Error('registry timeout')); });
    req.on('error', reject);
  });
}

async function loadRegistry(cap) {
  const all = [];
  let cursor = null;
  do {
    const { servers, next } = await fetchPage(100, cursor);
    all.push(...servers);
    cursor = next;
  } while (cursor && all.length < cap);
  return all;
}

function pickRemote(server) {
  const r = server.server && server.server.remotes;
  if (!Array.isArray(r) || !r.length) return null;
  for (const x of r) if (x && x.url && String(x.url).startsWith('http')) return x.url;
  return null;
}

/** Stratified-ish deterministic sample: stable hash so reruns pick the same endpoints. */
function sample(arr, n, seed) {
  const h = (s) => { let x = 2166136261; for (const c of s) { x ^= c.charCodeAt(0); x = Math.imul(x, 16777619); } return (x >>> 0) + seed; };
  return arr.map((s, i) => ({ s, k: h((s.server && s.server.name || '') + i) }))
    .sort((a, b) => a.k - b.k).slice(0, n).map((x) => x.s);
}

/** One initialize handshake. Returns {status, sid, serverInfo, httpOk}. */
function probe(url, timeoutMs) {
  return new Promise((resolve) => {
    const u = new URL(url);
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'correctover-spotcheck', version: '0.1.0' } } });
    const mod = u.protocol === 'http:' ? http : https;
    const req = mod.request(u, { method: 'POST', timeout: timeoutMs, headers: {
      'User-Agent': UA, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
      'Content-Length': Buffer.byteLength(body),
    } }, (res) => {
      let b = '';
      res.on('data', (c) => { if (b.length < 20000) b += c; });
      res.on('end', () => {
        let serverInfo = null;
        const m = b.match(/"serverInfo"\s*:\s*\{[^}]*"name"\s*:\s*"([^"]*)"/);
        if (m) serverInfo = m[1];
        resolve({ status: res.statusCode, sid: !!res.headers['mcp-session-id'], serverInfo, httpOk: res.statusCode >= 200 && res.statusCode < 300 });
      });
    });
    req.on('timeout', () => { req.destroy(); resolve({ status: 0, sid: false, serverInfo: null, httpOk: false, timeout: true }); });
    req.on('error', () => resolve({ status: 0, sid: false, serverInfo: null, httpOk: false }));
    req.end(body);
  });
}

function wilson(k, n, z = 1.96) {
  if (!n) return [0, 0];
  const p = k / n, z2 = z * z;
  const d = 1 + z2 / n;
  const c = p + z2 / (2 * n);
  const r = z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n));
  return [Math.max(0, (c - r) / d), Math.min(1, (c + r) / d)];
}

async function main() {
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  if (cmd !== 'mcp-registry' || argv.includes('--help') || argv.includes('-h')) {
    console.log('Usage: npx @correctover/spotcheck mcp-registry [--batch N] [--json] [--seed N] [--cap N]');
    process.exit(cmd === 'mcp-registry' ? 0 : 1);
  }
  const get = (f, d) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : d; };
  const batch = Math.max(1, Math.min(2000, Number(get('--batch', 50))));
  const seed = Number(get('--seed', 20261231));
  const cap = Number(get('--cap', 30000));
  const asJson = argv.includes('--json');

  const t0 = Date.now();
  const listed = await loadRegistry(cap);
  if (!listed.length) { console.error('registry returned zero servers'); process.exit(1); }
  const withRemote = listed.filter((s) => pickRemote(s));
  const chosen = sample(withRemote, batch, seed);

  const rows = [];
  let done = 0;
  const one = async (s) => {
    const url = pickRemote(s);
    const name = (s.server && s.server.name) || '(unnamed)';
    const p = await probe(url, 15000);
    let verdict;
    if (p.httpOk && p.serverInfo) verdict = p.sid ? 'reachable' : 'ANONYMOUS-HANDSHAKE';
    else if (p.httpOk && !p.serverInfo) verdict = 'reachable-no-init';
    else verdict = 'CLAIM-DRIFT (unreachable)';
    rows.push({ name, url, status: p.status, session_binding: p.sid, serverInfo: p.serverInfo || null, verdict });
    done++;
    if (!asJson) process.stderr.write(`  ${done}/${chosen.length}\r`);
  };
  const CONC = 8;
  let idx = 0;
  await Promise.all(Array.from({ length: Math.min(CONC, chosen.length) }, async () => {
    while (idx < chosen.length) { const i = idx++; await one(chosen[i]); }
  }));
  rows.sort((a, b) => a.name.localeCompare(b.name));
  const nReach = rows.filter((r) => r.verdict.startsWith('reachable') || r.verdict === 'ANONYMOUS-HANDSHAKE').length;
  const nAnon = rows.filter((r) => r.verdict === 'ANONYMOUS-HANDSHAKE').length;
  const nDrift = rows.filter((r) => r.verdict.startsWith('CLAIM-DRIFT')).length;
  const [lo, hi] = wilson(nAnon, nReach);
  const summary = {
    tool: '@correctover/spotcheck', version: '0.1.0', ts: new Date().toISOString(), seed,
    registry_listed: listed.length, with_remote: withRemote.length, probed: rows.length,
    reachable: nReach, anonymous_handshake: nAnon, claim_drift: nDrift,
    anon_rate: nReach ? Number((nAnon / nReach).toFixed(4)) : null,
    anon_rate_wilson95: nReach ? [Number(lo.toFixed(4)), Number(hi.toFixed(4))] : null,
    runtime_s: Number(((Date.now() - t0) / 1000).toFixed(1)),
    t0_baseline: { probed: 6923, anon_rate: 0.3645, wilson95: [0.349, 0.380], claim_drift: 465, claim_drift_rate: 0.129, doi: '10.5281/zenodo.24618874' },
    note: 'read-only initialize probes; no tools invoked; anonymous handshake = succeeds with no session binding and no auth (exposure signal, not a verdict of exploitability)',
  };
  if (asJson) console.log(JSON.stringify({ summary, results: rows }, null, 1));
  else {
    console.log('');
    console.log('== @correctover/spotcheck — mcp-registry spot check ==');
    console.log(`listed=${summary.registry_listed} probed=${rows.length} reachable=${nReach}`);
    console.log(`ANONYMOUS-HANDSHAKE: ${nAnon}/${nReach} (${summary.anon_rate}) Wilson95 ${summary.anon_rate_wilson95}`);
    console.log(`CLAIM-DRIFT (listed but unreachable): ${nDrift}`);
    console.log(`T0 full-census baseline: 36.45% anon (n=6,923), drift 12.9% — DOI 10.5281/zenodo.24618874`);
    console.log(`runtime ${summary.runtime_s}s | JSON: add --json`);
  }
  process.exit(0);
}
main().catch((e) => { console.error('error:', e.message); process.exit(1); });
