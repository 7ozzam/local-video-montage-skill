#!/usr/bin/env node
/**
 * Render a declarative multi-clip edit_plan.json through filmcraft-mcp-server over stdio
 * (bypasses per-tool MCP host timeouts).
 *
 * Usage:
 *   node render_montage.mjs <edit_plan.json> [--mode draft|final] [--suffix _custom]
 *
 * Env overrides:
 *   FILMCRAFT_MCP_BUNDLE  Path to filmcraft-mcp-server/dist/bundle.cjs
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const args = process.argv.slice(2);
if (args.length === 0 || args.includes("--help") || args.includes("-h")) {
  console.log("Usage: node render_montage.mjs <edit_plan.json> [--mode draft|final] [--suffix _v1]");
  process.exit(0);
}

const planPath = path.resolve(args[0]);
if (!fs.existsSync(planPath)) {
  console.error(`Edit plan not found: ${planPath}`);
  process.exit(1);
}

function getFlag(name, fallback) {
  const idx = args.indexOf(name);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback;
}

const mode = getFlag("--mode", "draft");
if (!["draft", "final"].includes(mode)) {
  console.error(`Invalid --mode "${mode}". Use "draft" or "final".`);
  process.exit(1);
}

const plan = JSON.parse(fs.readFileSync(planPath, "utf8"));
const suffix = getFlag("--suffix", mode === "draft" ? "_draft" : "_final");

const bundlePath =
  process.env.FILMCRAFT_MCP_BUNDLE ||
  path.join(os.homedir(), "mcp-servers", "filmcraft-mcp-server", "dist", "bundle.cjs");

if (!fs.existsSync(bundlePath)) {
  console.error(`filmcraft-mcp-server bundle not found at: ${bundlePath}`);
  console.error("Set FILMCRAFT_MCP_BUNDLE or build it in ~/mcp-servers/filmcraft-mcp-server/");
  process.exit(1);
}

const useProxy = mode === "draft" && plan.proxy && fs.existsSync(plan.proxy);
const inputPath = useProxy ? plan.proxy : plan.source;
const rotation = useProxy && plan.proxy_rotation !== undefined ? plan.proxy_rotation : (plan.rotation || 0);
const speakers = useProxy && plan.proxy_speakers ? plan.proxy_speakers : (plan.speakers || {});
const style = plan.style || {};

const outDir = plan.output_dir || path.dirname(plan.source);
const baseName = plan.base_name || path.basename(plan.source, path.extname(plan.source));
const finalOut = path.join(outDir, `${baseName}${suffix}.mp4`);
const tempDir = path.join(os.tmpdir(), `filmcraft_montage_${baseName}_${mode}`);
fs.mkdirSync(tempDir, { recursive: true });
fs.mkdirSync(outDir, { recursive: true });

const fps = mode === "draft" ? (style.draft_fps || 24) : (style.final_fps || 30);
const quality = mode === "draft" ? (style.draft_quality || 45) : (style.final_quality || 85);
const preset = style.preset || "Social Vertical 1080×1920";

const proc = spawn("node", [bundlePath], { stdio: ["pipe", "pipe", "pipe"] });
let nextId = 2;
const pending = new Map();

function callTool(name, toolArgs) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    proc.stdin.write(JSON.stringify({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: { name, arguments: toolArgs }
    }) + "\n");
  });
}

let buf = "";
proc.stdout.on("data", chunk => {
  buf += chunk.toString("utf8");
  const lines = buf.split("\n");
  buf = lines.pop();
  for (const line of lines) {
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    if (msg.id === 1) {
      proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
      run().catch(err => {
        console.error(err);
        proc.kill();
        process.exit(1);
      });
    } else if (pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(msg.error);
      else resolve(msg.result);
    }
  }
});
proc.stderr.on("data", d => process.stderr.write(d));

async function run() {
  const clipPaths = [];
  for (let i = 0; i < plan.clips.length; i++) {
    const clip = plan.clips[i];
    const dur = Number((clip.end - clip.start).toFixed(3));
    const sp = speakers[clip.speaker] || {};
    const pos = clip.position || sp.position;
    const z0 = clip.zoom_from ?? sp.base_scale ?? 100;
    const z1 = clip.zoom_to ?? z0;
    const clipOut = path.join(tempDir, `${String(i + 1).padStart(2, "0")}_${clip.id || "clip"}.mp4`);

    const motionEffect = { effect: "motion", params: { rotation } };
    if (pos) motionEffect.params.position = pos;
    if (z0 !== z1) {
      motionEffect.keyframes = {
        scale: [
          { seconds: 0, value: z0 },
          { seconds: dur, value: z1 }
        ]
      };
    } else {
      motionEffect.params.scale = z0;
    }

    const editArgs = {
      input_path: inputPath,
      output_path: clipOut,
      overwrite: true,
      start: clip.start,
      end: clip.end,
      fps,
      quality,
      preset,
      effects: [motionEffect, ...(clip.extra_effects || [])],
      texts: clip.texts || []
    };

    if (style.color_preset) editArgs.color_preset = style.color_preset;
    if (mode === "final" && style.audio_effects?.length) {
      editArgs.audio_effects = style.audio_effects;
    }

    console.error(`[${mode}] Rendering clip ${i + 1}/${plan.clips.length} (${clip.id || i + 1}, ${dur}s)...`);
    const res = await callTool("edit_video", editArgs);
    if (res.isError) throw new Error(res.content?.[0]?.text || `Clip ${i + 1} failed`);
    clipPaths.push(clipOut);
  }

  const concatArgs = {
    inputs: clipPaths,
    output_path: finalOut,
    overwrite: true,
    fps,
    quality,
    preset,
    save_project: true
  };

  if (style.transition) {
    concatArgs.transition = style.transition;
    concatArgs.transition_seconds = style.transition_seconds ?? 0.2;
  }
  if (mode === "final") {
    if (style.loudness_lufs !== undefined) concatArgs.loudness_lufs = style.loudness_lufs;
    if (style.interchange?.length) concatArgs.interchange = style.interchange;
  }

  console.error(`[${mode}] Concatenating ${clipPaths.length} clips -> ${finalOut}`);
  const concatRes = await callTool("concat_videos", concatArgs);
  if (concatRes.isError) throw new Error(concatRes.content?.[0]?.text || "Concat failed");
  console.log(concatRes.content?.[0]?.text || "{}");
  proc.kill();
  process.exit(0);
}

proc.stdin.write(JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "local-video-montage-render", version: "1.0.0" }
  }
}) + "\n");
