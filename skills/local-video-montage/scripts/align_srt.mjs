#!/usr/bin/env node
/**
 * Align a Whisper JSON transcript (raw or masri-writing cleaned) to a multi-clip
 * edit_plan.json timeline and export a synced SRT caption file.
 *
 * Usage:
 *   node align_srt.mjs <transcript.json> <edit_plan.json> <output_aligned.srt> [--max-chars 38]
 */
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
if (args.length < 3 || args.includes("--help") || args.includes("-h")) {
  console.log("Usage: node align_srt.mjs <transcript.json> <edit_plan.json> <output_aligned.srt> [--max-chars 38]");
  process.exit(0);
}

const maxCharsIdx = args.indexOf("--max-chars");
const maxChars = maxCharsIdx !== -1 && args[maxCharsIdx + 1] ? Number(args[maxCharsIdx + 1]) : 0;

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

function wrapCaption(text, limit) {
  if (!limit || text.length <= limit) return text;
  const words = text.split(/\s+/);
  const lines = [];
  let current = "";
  for (const w of words) {
    if (!current) {
      current = w;
    } else if ((current.length + 1 + w.length) <= limit) {
      current += " " + w;
    } else {
      lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  // Balance 2-line wraps slightly if more than 2 lines aren't needed
  return lines.join("\n");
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
    const rawText = String(seg.text || "").trim();
    if (!rawText) continue;

    const formatted = wrapCaption(rawText, maxChars);
    cues.push(`${cueIdx++}\n${fmtSrtTime(outStart)} --> ${fmtSrtTime(outEnd)}\n${formatted}\n`);
  }

  timelineCursor += clipDur;
}

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, cues.join("\n"), "utf8");
console.log(JSON.stringify({
  success: true,
  cues: cueIdx - 1,
  max_chars: maxChars || null,
  duration_seconds: Number(timelineCursor.toFixed(3)),
  output: outPath
}, null, 2));
