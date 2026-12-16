#!/usr/bin/env node
/**
 * Transcribe a local audio or video file to JSON + SRT via local-whisper-mcp over stdio.
 *
 * Usage:
 *   node transcribe.mjs <media_path> [options]
 *
 * Options:
 *   --lang <code>        Language code (e.g. ar, en) or auto (default: auto)
 *   --model <name>       Whisper model (default: large-v3-turbo-q8_0; use large-v3 for max dialect accuracy)
 *   --hints "a,b,c"      Up to ~8 comma-separated proper nouns / dialect / loanword hints
 *   --clean-audio        Pre-filter audio with FFmpeg (16 kHz mono WAV + highpass/denoise/loudnorm) before ASR
 *   --accurate           Shorthand for --model large-v3 --clean-audio
 *   --preset egyptian    Sets --lang ar, --clean-audio, and defaults model to large-v3
 *   --no-vad             Disable voice activity detection (useful if quiet speech is missed)
 *
 * Env overrides:
 *   LOCAL_WHISPER_BIN           Path to local-whisper-mcp executable
 *   LOCAL_WHISPER_ALLOWED_ROOTS Allowed folders/drives (auto-includes input & temp folders)
 *   FFMPEG_BIN                  Path to ffmpeg executable (used when --clean-audio is enabled)
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";

const args = process.argv.slice(2);
if (args.length === 0 || args.includes("--help") || args.includes("-h")) {
  console.log(
    'Usage: node transcribe.mjs <media_path> [--lang ar] [--model large-v3-turbo-q8_0|large-v3] [--hints "a,b"] [--clean-audio] [--accurate] [--preset egyptian] [--no-vad]'
  );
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

const preset = (getFlag("--preset", "") || "").toLowerCase();
const accurate = args.includes("--accurate");
const isEgyptian = preset === "egyptian" || preset === "masri";

const lang = getFlag("--lang", isEgyptian ? "ar" : "auto");
const model = getFlag("--model", accurate || isEgyptian ? "large-v3" : "large-v3-turbo-q8_0");
const cleanAudio = args.includes("--clean-audio") || accurate || isEgyptian;
const hintsRaw = getFlag("--hints", "");
const hints = hintsRaw ? hintsRaw.split(",").map(s => s.trim()).filter(Boolean) : undefined;
const vad = args.includes("--no-vad") ? false : undefined;

const exeName = process.platform === "win32" ? "local-whisper-mcp.exe" : "local-whisper-mcp";
const whisperBin = process.env.LOCAL_WHISPER_BIN || path.join(os.homedir(), "mcp-servers", "local-whisper-mcp", exeName);
if (!fs.existsSync(whisperBin)) {
  console.error(`local-whisper-mcp binary not found at: ${whisperBin}`);
  console.error("Set LOCAL_WHISPER_BIN or install it into ~/mcp-servers/local-whisper-mcp/");
  process.exit(1);
}

function walkForFile(dir, targetName, maxDepth) {
  if (maxDepth < 0) return null;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isFile() && entry.name.toLowerCase() === targetName) return full;
    if (entry.isDirectory()) {
      const hit = walkForFile(full, targetName, maxDepth - 1);
      if (hit) return hit;
    }
  }
  return null;
}

function findFfmpeg() {
  if (process.env.FFMPEG_BIN && fs.existsSync(process.env.FFMPEG_BIN)) return process.env.FFMPEG_BIN;
  const probe = spawnSync(process.platform === "win32" ? "where" : "which", ["ffmpeg"], { encoding: "utf8" });
  if (probe.status === 0 && probe.stdout.trim()) return probe.stdout.trim().split(/\r?\n/)[0];
  if (process.platform === "win32") {
    const wingetBase = path.join(os.homedir(), "AppData", "Local", "Microsoft", "WinGet", "Packages");
    if (fs.existsSync(wingetBase)) {
      for (const dir of fs.readdirSync(wingetBase)) {
        if (!dir.toLowerCase().includes("ffmpeg")) continue;
        const hit = walkForFile(path.join(wingetBase, dir), "ffmpeg.exe", 4);
        if (hit) return hit;
      }
    }
  }
  return null;
}

// Optional speech pre-conditioning (16 kHz mono WAV + highpass + FFT denoise + loudnorm)
let transcribeInput = mediaPath;
let tempWav = null;
if (cleanAudio) {
  const ffmpeg = findFfmpeg();
  if (!ffmpeg) {
    console.error("[WARN] --clean-audio requested but FFmpeg was not found; falling back to raw media.");
  } else {
    tempWav = path.join(os.tmpdir(), `whisper_clean_${Date.now()}_${path.basename(mediaPath, path.extname(mediaPath))}.wav`);
    console.error(`Pre-cleaning speech audio via FFmpeg -> ${tempWav}`);
    const ff = spawnSync(
      ffmpeg,
      [
        "-y",
        "-i", mediaPath,
        "-vn",
        "-ac", "1",
        "-ar", "16000",
        "-af", "highpass=f=80,lowpass=f=7600,afftdn=nf=-25,loudnorm=I=-16:TP=-1.5:LRA=11",
        "-c:a", "pcm_s16le",
        tempWav
      ],
      { stdio: ["ignore", "ignore", "pipe"], encoding: "utf8" }
    );
    if (ff.status === 0 && fs.existsSync(tempWav)) {
      transcribeInput = tempWav;
    } else {
      console.error("[WARN] FFmpeg audio cleanup failed; falling back to raw media.");
      if (fs.existsSync(tempWav)) fs.unlinkSync(tempWav);
      tempWav = null;
    }
  }
}

function cleanupTemp() {
  if (tempWav && fs.existsSync(tempWav)) {
    try { fs.unlinkSync(tempWav); } catch {}
  }
}

// Ensure model is downloaded synchronously before starting MCP stdio session
const modelsDir = process.env.LOCAL_WHISPER_MODELS_DIR || path.join(os.homedir(), ".local-whisper-mcp", "models");
const expectedFile = model.endsWith(".bin") ? model : `ggml-${model}.bin`;
if (!fs.existsSync(path.join(modelsDir, expectedFile))) {
  console.error(`Model ${expectedFile} not cached yet — downloading via local-whisper-mcp download ${model}...`);
  const dl = spawnSync(whisperBin, ["download", model], { stdio: "inherit" });
  if (dl.status !== 0) {
    cleanupTemp();
    console.error("Model download failed.");
    process.exit(dl.status || 1);
  }
}

// Ensure allowedRoots covers the input file (and temp folder if --clean-audio was used)
const sep = process.platform === "win32" ? ";" : ":";
const mediaRoot = path.parse(mediaPath).root || path.dirname(mediaPath);
const existingRoots = process.env.LOCAL_WHISPER_ALLOWED_ROOTS
  ? process.env.LOCAL_WHISPER_ALLOWED_ROOTS.split(sep)
  : [os.homedir()];
const extraRoots = [mediaRoot, path.dirname(mediaPath)];
if (tempWav) extraRoots.push(path.dirname(tempWav));
const allowedRoots = Array.from(new Set([...existingRoots, ...extraRoots])).join(sep);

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
        cleanupTemp();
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

  const commonArgs = { path: transcribeInput, language: lang, model };
  if (hints && hints.length > 0) commonArgs.hints = hints;
  if (vad !== undefined) commonArgs.vad = vad;

  console.error(`Transcribing JSON (${lang}, ${model}, cleanAudio=${Boolean(tempWav)}) -> ${jsonOut}`);
  const jsonRes = await callTool("transcribe", { ...commonArgs, format: "json" });
  if (jsonRes.isError) throw new Error(jsonRes.content?.[0]?.text || "JSON transcription failed");
  fs.writeFileSync(jsonOut, jsonRes.content?.[0]?.text || "", "utf8");

  console.error(`Transcribing SRT (${lang}, ${model}, cleanAudio=${Boolean(tempWav)}) -> ${srtOut}`);
  const srtRes = await callTool("transcribe", { ...commonArgs, format: "srt" });
  if (srtRes.isError) throw new Error(srtRes.content?.[0]?.text || "SRT transcription failed");
  fs.writeFileSync(srtOut, srtRes.content?.[0]?.text || "", "utf8");

  cleanupTemp();
  console.log(JSON.stringify({
    success: true,
    model,
    language: lang,
    cleaned_audio: Boolean(tempWav),
    json: jsonOut,
    srt: srtOut,
    next_step: isEgyptian
      ? "Run masri-writing (references/transcript-and-captions.md) on the JSON to produce *.transcript.cleaned.json before aligning SRT captions."
      : undefined
  }, null, 2));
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
    clientInfo: { name: "local-video-montage-transcribe", version: "1.1.0" }
  }
}) + "\n");
