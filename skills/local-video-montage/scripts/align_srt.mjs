#!/usr/bin/env node
/**
 * Align a raw Whisper JSON transcript to a multi-clip edit_plan.json timeline and export SRT.
 *
 * Usage:
 *   node align_srt.mjs <raw.transcript.json> <edit_plan.json> <output_aligned.srt>
 */
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
if (args.length < 3 || args.includes("--help") || args.includes("-h")) {
  console.log("Usage: node align_srt.mjs <raw.transcript.json> <edit_plan.json> <output_aligned.srt>");
  process.exit(0);
}

const transcript = JSON.parse(fs.readFileSync(path.resolve(args[0]), "utf8"));
const plan = JSON.parse(fs.readFileSync(path.resolve(args[1]), "utf8"));
const outPath = path.resolve(args[2]);

const segments = transcript.segments || [];
const clips = plan.clips || [];

function fmtSrtTime(sec) {
  const s = Math.max(0, sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = Math.floor(s % 60);
  const ms = Math.round((s - Math.floor(s)) * 1000);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(ss).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}

let timelineCursor = 0;
let cueIdx = 1;
const cues = [];

for (const clip of clips) {
  const clipStart = Number(clip.start);
  const clipEnd = Number(clip.end);
  const clipDur = Math.max(0, clipEnd - clipStart);

  for (const seg of segments) {
    if (seg.end <= clipStart || seg.start >= clipEnd) continue;
    const localStart = Math.max(0, seg.start - clipStart);
    const localEnd = Math.min(clipDur, seg.end - clipStart);
    if (localEnd - localStart < 0.08) continue;

    const outStart = timelineCursor + localStart;
    const outEnd = timelineCursor + localEnd;
    const text = String(seg.text || "").trim();
    if (!text) continue;

    cues.push(`${cueIdx++}\n${fmtSrtTime(outStart)} --> ${fmtSrtTime(outEnd)}\n${text}\n`);
  }

  timelineCursor += clipDur;
}

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, cues.join("\n"), "utf8");
console.log(JSON.stringify({ success: true, cues: cueIdx - 1, duration_seconds: Number(timelineCursor.toFixed(3)), output: outPath }, null, 2));
