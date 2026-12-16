#!/usr/bin/env node
/**
 * Transcribe a local audio or video file to JSON + SRT via local-whisper-mcp over stdio.
 *
 * Usage:
 *   node transcribe.mjs <media_path> [--lang ar] [--model large-v3-turbo-q8_0] [--hints "Name1,Name2"] [--no-vad]
 *
 * Env overrides:
 *   LOCAL_WHISPER_BIN           Path to local-whisper-mcp executable
 *   LOCAL_WHISPER_ALLOWED_ROOTS Allowed folders/drives (auto-includes input file's root)
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";

const args = process.argv.slice(2);
if (args.length === 0 || args.includes("--help") || args.includes("-h")) {
  console.log(`Usage: node transcribe.mjs <media_path> [--lang ar] [--model large-v3-turbo-q8_0] [--hints "a,b"] [--no-vad]`);
  process.exit(0);
}

const mediaPath = path.resolve(args[0]);
if (!fs.existsSync(mediaPath)) {
  console.error(`File not found: ${mediaPath}`);
  process.exit(1);
}

function getFlag(name, fallback = undefined) {
  const idx = args.indexOf(name);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback;
}

const lang = getFlag("--lang", "auto");
const model = getFlag("--model", "large-v3-turbo-q8_0");
const hintsRaw = getFlag("--hints", "");
const hints = hintsRaw ? hintsRaw.split(",").map(s => s.trim()).filter(Boolean) : undefined;
const vad = args.includes("--no-vad") ? false : undefined;

const exeName = process.platform === "win32" ? "local-whisper-mcp.exe" : "local-whisper-mcp";
const whisperBin = process.env.LOCAL_WHISPER_BIN || path.join(os.homedir(), "mcp-servers", "local-whisper-mcp", exeName);
if (!fs.existsSync(whisperBin)) {
  console.error(`local-whisper-mcp binary not found at: ${whisperBin}`);
  console.error(`Set LOCAL_WHISPER_BIN or install it into ~/mcp-servers/local-whisper-mcp/`);
  process.exit(1);
}

// Ensure model is downloaded synchronously before starting MCP stdio session
const modelsDir = process.env.LOCAL_WHISPER_MODELS_DIR || path.join(os.homedir(), ".local-whisper-mcp", "models");
const expectedFile = model.endsWith(".bin") ? model : `ggml-${model}.bin`;
if (!fs.existsSync(path.join(modelsDir, expectedFile))) {
  console.error(`Model ${expectedFile} not cached yet — downloading via local-whisper-mcp download ${model}...`);
  const dl = spawnSync(whisperBin, ["download", model], { stdio: "inherit" });
  if (dl.status !== 0) {
    console.error("Model download failed.");
    process.exit(dl.status || 1);
  }
}

// Ensure allowedRoots covers the media file's drive/directory
const sep = process.platform === "win32" ? ";" : ":";
const mediaRoot = path.parse(mediaPath).root || path.dirname(mediaPath);
const existingRoots = process.env.LOCAL_WHISPER_ALLOWED_ROOTS
  ? process.env.LOCAL_WHISPER_ALLOWED_ROOTS.split(sep)
  : [os.homedir()];
const allowedRoots = Array.from(new Set([...existingRoots, mediaRoot, path.dirname(mediaPath)])).join(sep);

const proc = spawn(whisperBin, [], {
  stdio: ["pipe", "pipe", "pipe"],
  env: { ...process.env, LOCAL_WHISPER_ALLOWED_ROOTS: allowedRoots }
});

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
  const baseNoExt = mediaPath.replace(/\.[^.]+$/, "");
  const jsonOut = `${baseNoExt}.transcript.json`;
  const srtOut = `${baseNoExt}.srt`;

  const commonArgs = { path: mediaPath, language: lang, model };
  if (hints && hints.length > 0) commonArgs.hints = hints;
  if (vad !== undefined) commonArgs.vad = vad;

  console.error(`Transcribing JSON (${lang}, ${model}) -> ${jsonOut}`);
  const jsonRes = await callTool("transcribe", { ...commonArgs, format: "json" });
  if (jsonRes.isError) throw new Error(jsonRes.content?.[0]?.text || "JSON transcription failed");
  fs.writeFileSync(jsonOut, jsonRes.content?.[0]?.text || "", "utf8");

  console.error(`Transcribing SRT (${lang}, ${model}) -> ${srtOut}`);
  const srtRes = await callTool("transcribe", { ...commonArgs, format: "srt" });
  if (srtRes.isError) throw new Error(srtRes.content?.[0]?.text || "SRT transcription failed");
  fs.writeFileSync(srtOut, srtRes.content?.[0]?.text || "", "utf8");

  console.log(JSON.stringify({ success: true, json: jsonOut, srt: srtOut }, null, 2));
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
    clientInfo: { name: "local-video-montage-transcribe", version: "1.0.0" }
  }
}) + "\n");
