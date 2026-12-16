#!/usr/bin/env node
/**
 * Create a fast low-resolution proxy for rapid draft iteration using FFmpeg.
 * Auto-detects FFmpeg on PATH or in WinGet/Scoop/Chocolatey directories.
 *
 * Usage:
 *   node make_proxy.mjs <input_video> <output_proxy.mp4> [--height 960] [--fps 24] [--rotate 0|90|180|270]
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const args = process.argv.slice(2);
if (args.length < 2 || args.includes("--help") || args.includes("-h")) {
  console.log("Usage: node make_proxy.mjs <input_video> <output_proxy.mp4> [--height 960] [--fps 24] [--rotate 0|90|180|270]");
  process.exit(0);
}

const inputPath = path.resolve(args[0]);
const outputPath = path.resolve(args[1]);
if (!fs.existsSync(inputPath)) {
  console.error(`Input not found: ${inputPath}`);
  process.exit(1);
}

function getFlag(name, fallback) {
  const idx = args.indexOf(name);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback;
}

const targetHeight = Number(getFlag("--height", "960"));
const fps = Number(getFlag("--fps", "24"));
const rotate = Number(getFlag("--rotate", "0"));

function findFfmpeg() {
  if (process.env.FFMPEG_BIN && fs.existsSync(process.env.FFMPEG_BIN)) return process.env.FFMPEG_BIN;
  const probe = spawnSync(process.platform === "win32" ? "where" : "which", ["ffmpeg"], { encoding: "utf8" });
  if (probe.status === 0 && probe.stdout.trim()) return probe.stdout.trim().split(/\r?\n/)[0];

  // Fallback search in WinGet Packages on Windows
  if (process.platform === "win32") {
    const wingetBase = path.join(os.homedir(), "AppData", "Local", "Microsoft", "WinGet", "Packages");
    if (fs.existsSync(wingetBase)) {
      for (const dir of fs.readdirSync(wingetBase)) {
        if (!dir.toLowerCase().includes("ffmpeg")) continue;
        const pkgDir = path.join(wingetBase, dir);
        const found = walkForFile(pkgDir, "ffmpeg.exe", 4);
        if (found) return found;
      }
    }
  }
  return null;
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

const ffmpeg = findFfmpeg();
if (!ffmpeg) {
  console.error("FFmpeg not found. Install FFmpeg or set FFMPEG_BIN.");
  process.exit(1);
}

const filters = [];
if (rotate === 90) filters.push("transpose=1");
else if (rotate === 270 || rotate === -90) filters.push("transpose=2");
else if (rotate === 180) filters.push("transpose=1,transpose=1");
filters.push(`scale=-2:${targetHeight}`);

fs.mkdirSync(path.dirname(outputPath), { recursive: true });
const ffArgs = [
  "-y",
  "-i", inputPath,
  "-vf", filters.join(","),
  "-r", String(fps),
  "-c:v", "libx264",
  "-preset", "ultrafast",
  "-crf", "28",
  "-c:a", "aac",
  "-b:a", "128k",
  outputPath
];

console.error(`Running: ${ffmpeg} ${ffArgs.join(" ")}`);
const res = spawnSync(ffmpeg, ffArgs, { stdio: "inherit" });
if (res.status !== 0) process.exit(res.status || 1);
console.log(JSON.stringify({ success: true, proxy: outputPath, height: targetHeight, fps, rotate }, null, 2));
