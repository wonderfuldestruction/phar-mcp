#!/usr/bin/env node
// Asserts the lean/full tool-profile contract between dist builds:
// - lean exposes exactly the expected count and never leaks full-only tools
// - full exposes the complete surface
// - lean is a strict subset of full
import { spawn } from "node:child_process";

const FULL_ONLY = [
  "pharaoh_vote_build_tx",
  "pharaoh_xphar_build_tx",
  "pharaoh_p33_build_tx",
  "pharaoh_autovault_build_tx",
  "pharaoh_legacy_liquidity_build_tx",
  "pharaoh_legacy_swap_build_tx",
  "pharaoh_cl_liquidity_build_tx",
  "pharaoh_cl_swap_build_tx",
  "pharaoh_universal_router_build_tx",
  "pharaoh_gauge_build_tx",
  "pharaoh_dlmm_build_tx",
  "pharaoh_validation_readiness_read",
  "pharaoh_acceptance_status_read"
];
const EXPECTED_FULL_COUNT = 42;
const EXPECTED_LEAN_COUNT = EXPECTED_FULL_COUNT - FULL_ONLY.length;

function listTools(profile) {
  return new Promise((resolve, reject) => {
    const child = spawn("node", ["dist/index.js"], {
      cwd: process.cwd(),
      env: { ...process.env, PHARMCP_PROFILE: profile },
      stdio: ["pipe", "pipe", "pipe"]
    });
    let buffer = "";
    let settled = false;
    const fail = (err) => {
      if (!settled) {
        settled = true;
        child.kill();
        reject(err);
      }
    };
    child.stdout.on("data", (chunk) => {
      buffer += chunk.toString();
      let index;
      while ((index = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        if (!line) continue;
        let message;
        try {
          message = JSON.parse(line);
        } catch {
          continue;
        }
        if (message.result?.tools) {
          if (!settled) {
            settled = true;
            child.kill();
            resolve(message.result.tools.map((tool) => tool.name));
          }
        }
      }
    });
    child.on("error", fail);
    const send = (message) => child.stdin.write(`${JSON.stringify(message)}\n`);
    send({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "phar-mcp-profile-check", version: "0.0.0" }
      }
    });
    send({ jsonrpc: "2.0", method: "notifications/initialized" });
    send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    setTimeout(() => fail(new Error(`tools/list timed out for profile ${profile}`)), 15000);
  });
}

const [lean, full] = await Promise.all([listTools("lean"), listTools("full")]);
const leanSet = new Set(lean);
const fullSet = new Set(full);

const failures = [];
if (full.length !== EXPECTED_FULL_COUNT) failures.push(`full tool count ${full.length} != ${EXPECTED_FULL_COUNT}`);
if (lean.length !== EXPECTED_LEAN_COUNT) failures.push(`lean tool count ${lean.length} != ${EXPECTED_LEAN_COUNT}`);
for (const name of FULL_ONLY) {
  if (!fullSet.has(name)) failures.push(`full-only tool missing in full profile: ${name}`);
  if (leanSet.has(name)) failures.push(`full-only tool leaked into lean profile: ${name}`);
}
for (const name of lean) {
  if (!fullSet.has(name)) failures.push(`lean tool missing in full profile: ${name}`);
}
for (const required of ["pharaoh_build_tx", "pharaoh_read", "pharaoh_functions_list", "pharaoh_function_inputs_get"]) {
  if (!leanSet.has(required)) failures.push(`lean profile missing generic capability: ${required}`);
}

console.log(JSON.stringify({
  ok: failures.length === 0,
  leanCount: lean.length,
  fullCount: full.length,
  fullOnlyCount: FULL_ONLY.length,
  failures
}, null, 2));
process.exit(failures.length ? 1 : 0);
