---
name: local-video-montage
description: >-
  End-to-end, agent-agnostic framework for turning raw video footage into polished
  Shorts, Reels, or edited montages completely locally using FilmCraft MCP, Local
  Whisper MCP, and FFmpeg. Use when asked to transcribe raw footage (including
  multilingual or dialectal Arabic/Egyptian videos), find clean takes, build
  speaker-focused dynamic cuts with slow zooms, transitions, beat titles, color
  grades, audio cleanup, synced SRT captions, and editable timelines (.fcproj /
  FCPXML), following a fast draft-first then final-export workflow.
---

# Local Video Montage Framework

A repeatable, client-agnostic workflow for transforming raw camera footage into polished, dynamic video edits (vertical Shorts/Reels or horizontal cuts) **100% locally** using **Local Whisper MCP**, **FilmCraft MCP**, and **FFmpeg**.

> **Capabilities & cross-client setup:** Before running this workflow on a new machine, verify the required binaries and shared MCP installations in [references/capabilities-and-setup.md](./references/capabilities-and-setup.md).

---

## Core Principles

1. **Never edit blind:** Always inspect `get_media_info` and visually verify actual frames with `render_frame` before committing to rotation, framing, or speaker assignment.
2. **Verify who is speaking, don't guess:** On multi-speaker footage, check mouth movement, gaze, or ask the user on the first turn before rendering speaker-tracking cuts.
3. **Draft fast, render final once:** Never burn 10+ minutes rendering 4K 60fps for a first review. Use a fast proxy or draft settings (`--mode draft`) to lock timing, speaker switches, and callouts first, then switch to `--mode final` on the full-resolution source.
4. **Drive long renders via stdio runner:** Many MCP hosts enforce a 2–3 minute per-tool timeout. Use [scripts/render_montage.mjs](./scripts/render_montage.mjs) to drive `filmcraft-mcp-server` directly over stdio for multi-clip timelines and full-resolution exports.
5. **Keep everything editable & non-destructive:** Never overwrite raw footage. Always export `.fcproj` (FilmCraft) and interchange timelines (`fcpxml` / `otio`) on final renders alongside time-aligned `.srt` captions.

---

## Required Capabilities

| Capability | Provider | Purpose |
| :--- | :--- | :--- |
| **Local Transcription** | `local-whisper-mcp` (`whisper.cpp` Vulkan/Metal/CPU) | Timestamped JSON transcripts for cut planning & SRT captions (supports `language`, `hints`, GPU offload) |
| **Video Engine & NLE** | FilmCraft (`filmcraft-cli`) + `filmcraft-mcp-server` | Frame-accurate trim, `motion` keyframes (pan/scale/rotation), Lumetri color looks, RTL/multilingual text, 112 transitions, audio DSP, `.fcproj` / `fcpxml` export |
| **Media Decoding & Proxies** | `ffmpeg` | Enables `local-whisper-mcp` to read MP4/MOV/MKV directly, cleans noisy speech audio before ASR (`--clean-audio`), and creates fast low-res proxies for draft iteration |
| **Batch Orchestration** | Node.js ≥ 20 | Runs the included helper scripts in `./scripts/` without MCP client timeout limits |
| **Egyptian Arabic Linguistic Polish** *(recommended for Egyptian videos)* | [`masri-writing`](https://github.com/7ozzam/masri-writing-skill) skill | Generates pre-ASR Whisper hints, repairs Whisper phonetic mistakes in Egyptian transcripts without turning them into MSA, formats mobile captions, and writes punchy Egyptian hooks/beat titles |

See [references/capabilities-and-setup.md](./references/capabilities-and-setup.md) for installation paths, environment variables (`LOCAL_WHISPER_ALLOWED_ROOTS`, `FILMCRAFT_CLI`), and registration for Antigravity, Claude Code, Claude Desktop, and Codex.

---

## The 7-Phase Workflow

### Phase 0 — Preflight & Model Check
1. Verify FilmCraft is ready (`get_filmcraft_status` → `ready: true`).
2. Verify Local Whisper status (`status` → `ffmpeg: true`, GPU runtime detected, and `allowedRoots` includes the drive/folder containing the raw footage).
3. Ensure the Whisper model is already downloaded before transcribing to avoid mid-download exceptions:
   ```bash
   local-whisper-mcp download large-v3-turbo-q8_0
   # Or for maximum accuracy on heavy dialects (e.g. Egyptian Arabic):
   local-whisper-mcp download large-v3
   ```

### Phase 1 — Media Audit & Visual Inspection
1. Run `get_media_info` on each raw video to record:
   - Resolution & orientation (`width × height`), frame rate (`fps`), codec, duration, and audio sample rate.
2. Render preview frames (`render_frame` at early + mid timestamps) and inspect them visually:
   - **Check orientation:** Mobile/camera footage is sometimes stored sideways (e.g., 90° counterclockwise inside a `3840×2160` container).
   - **Map subjects:** Note where each speaker sits in the frame (e.g., Left speaker vs. Right speaker) and check for dead background space between them.

### Phase 2 — High-Accuracy Transcription, Dialect Polish & Beat Sheet
1. **Prepare pre-ASR hints (critical for dialect & proper nouns):**
   - Before calling Whisper, list **5–8 short hints** (speaker names/nicknames, topic nouns, tricky dialect words, and English loanwords). If the video is in **Egyptian Arabic** and the **`masri-writing`** skill is available, follow its `references/transcript-and-captions.md` hints rules.
2. **Transcribe with speech pre-cleaning for noisy rooms / heavy dialects:**
   ```bash
   # Fast mode (clean studio audio):
   node scripts/transcribe.mjs "<video_path>" --lang ar --hints "HostName,TopicTerm"

   # High-accuracy Egyptian Arabic mode (FFmpeg speech denoise + large-v3 full model):
   node scripts/transcribe.mjs "<video_path>" --preset egyptian --hints "حس,المريخ,البوصة,Mars Climate Orbiter"
   ```
   - `--clean-audio` (included in `--preset egyptian` and `--accurate`) extracts a 16 kHz mono WAV with `highpass=f=80,lowpass=f=7600,afftdn,loudnorm` before running Whisper, dramatically cutting café/room noise errors.
   - Always pass explicit `--lang ar` for Arabic (never leave on `auto`). If quiet speech is clipped, add `--no-vad`.
3. **Post-ASR Linguistic Cleanup (Mandatory for Egyptian Arabic when `masri-writing` is installed):**
   - Activate the **`masri-writing`** skill (`references/transcript-and-captions.md`) and repair phonetic ASR mistakes in `<video>.transcript.json` → save as `<video>.transcript.cleaned.json`:
     - Fix systematic Whisper confusions (`ص/س`, `ظ/ض/ز`, `د/ت`, word-boundary splits, mangled nouns/loanwords).
     - **Keep every `start`/`end` timestamp untouched** and **never convert spoken Egyptian into formal MSA**.
   - Use `<video>.transcript.cleaned.json` as the source of truth for beat planning, on-screen callouts, and synced `.srt` captions.
4. Read the cleaned transcript and divide the raw file into:
   - **Discard:** Setup chatter, false starts, interruptions, outtakes.
   - **Clean Take(s):** Exact `[start, end]` range of the usable take.
   - **Beat / Speaker Table:** Break the clean take into numbered clips on every speaker switch or topic beat:
     - `start`, `end` (seconds in raw file)
     - `speaker` (e.g., `speaker_a` / `speaker_b` / `wide`)
     - `beat_role` (`hook`, `explanation`, `analogy`, `fact`, `reaction`, `punchline`)
     - `callout_text` (optional short on-screen overlay — drafted with **`masri-writing`** for natural Egyptian hooks instead of stiff MSA headlines)
5. **Speaker Verification Check (Mandatory for 2+ speakers):**
   - Render a frame 1–2 seconds into Clip 1 and Clip 2 and visually confirm which speaker's mouth/posture matches the speaker who opens Clip 1 (or ask the user once if ambiguous). **Never guess speaker-to-position mapping.**

### Phase 3 — Framing & Coordinate Calibration (0.5s Tests)
Before building a multi-clip timeline, calibrate `rotation`, `position`, and `scale` using 0.5-second test renders + `render_frame`:

- **Critical FilmCraft Coordinate Rules:**
  1. `edit_video` builds its internal sequence at the **source media dimensions** (e.g., `3840×2160`, center `[1920, 1080]`). When exporting with `preset: "Social Vertical 1080×1920"`, FilmCraft **center-crops** that sequence to 9:16.
  2. **Avoid the empty-wall 2-shot trap:** Keeping `position` centered on a 2-person wide shot crops both speakers near the outer edges and stares at the wall between them. Instead, calibrate a dedicated `position: [x, y]` for each speaker so every active speaker is dead-center.
  3. **Avoid the black-border trap:** Do **not** replace `preset: "Social Vertical 1080×1920"` with raw `width`/`height` (e.g., `540×960`) on a rotated 4K source — FilmCraft will shrink/letterbox the frame inside black bars. For fast low-res drafts, either generate a proxy with [scripts/make_proxy.mjs](./scripts/make_proxy.mjs) OR keep the `preset` and drop `fps` + `quality`.
- Test each speaker preset (`rotation`, `position`, `scale`) on a 0.5-second clip and inspect with `render_frame` until both faces are cleanly framed with zero black borders.

### Phase 4 — Declarative Edit Plan (`edit_plan.json`)
Author a single reusable JSON plan (see [examples/edit_plan.example.json](./examples/edit_plan.example.json)) containing:
- `source`: Raw video path (and optional `proxy` path for ultra-fast drafts)
- `output_dir` & `base_name`
- `rotation`: `0`, `90`, `-90`, or `180`
- `speakers`: Named framing presets (`{ "position": [x, y], "base_scale": 110 }`)
- `style`: `preset`, `color_preset`, `transition`, `transition_seconds`, `audio_effects`, `loudness_lufs`
- `clips`: Ordered list of `{ start, end, speaker, zoom_from, zoom_to, texts[] }`

### Phase 5 — Fast Draft Iteration (`--mode draft`)
1. **(Recommended for 4K 60fps sources)** Create a fast proxy once (~10–20s via FFmpeg):
   ```bash
   node scripts/make_proxy.mjs "<raw_video>" "<proxy_video>" --rotate 90
   ```
   *(When using a pre-rotated proxy, set `proxy_rotation: 0` and calibrated proxy coordinates, OR skip the proxy and let `--mode draft` render directly from source at `fps: 24, quality: 45` with heavy audio DSP disabled.)*
2. Run the montage builder in **draft mode**:
   ```bash
   node scripts/render_montage.mjs "<edit_plan.json>" --mode draft
   ```
   - Uses dynamic speaker switching, slow keyframed zoom-ins (`110% → 120%` standard, `114% → 128%` on hooks/punchlines), snappy `0.15s–0.25s` transitions (`zoom_blur`, `whip`, or `cross_dissolve`), and beat callouts.
   - Skips slow audio DSP (`denoise`, `speech_enhance`, `loudness_lufs`) during draft passes for faster turnaround.

### Phase 6 — Visual QA & Synced Captions
1. **Mandatory Visual QA before showing the user:**
   - Call `render_frame` on the rendered draft at **at least 3 timestamps**:
     1. Clip 1 (hook title + Speaker A framing)
     2. Clip 2 (Speaker B switch framing)
     3. A mid-video beat callout (text legibility, RTL Arabic shaping, no edge clipping, no black bars)
   - Inspect every rendered PNG. If anything is cropped, reversed, or malformed, fix `edit_plan.json` and re-render before handing it to the user.
2. Generate time-aligned `.srt` captions synchronized to the cut timeline (preferring `<video>.transcript.cleaned.json` after `masri-writing` cleanup, with `--max-chars 38` for vertical mobile readability):
   ```bash
   node scripts/align_srt.mjs "<video.transcript.cleaned.json>" "<edit_plan.json>" "<output.srt>" --max-chars 38
   ```
3. Share the draft `.mp4` with the user for timing, pacing, and text review. Iterate on `edit_plan.json` until approved.

### Phase 7 — Final Export & Editable Handoff (`--mode final`)
Once the user approves the draft:
1. Run the exact same plan in **final mode** against the full-resolution source:
   ```bash
   node scripts/render_montage.mjs "<edit_plan.json>" --mode final
   ```
   - Enables full output preset (`Social Vertical 1080×1920`, `30` or `60` fps), color grade (e.g., `Teal Shadows, Warm Skin`), audio cleanup (`speech_enhance` + `denoise`), broadcast/social loudness (`loudness_lufs: -14`), plus editable `.fcproj` and `.fcpxml` timelines.
2. Run a final `render_frame` sanity check on the final `.mp4`.
3. Deliver clickable links to:
   - Final `.mp4`
   - Editable `.fcproj` (FilmCraft) and `.fcpxml` (DaVinci Resolve / Premiere / Final Cut)
   - Synced `.srt` captions

---

## Montage Pacing & Style Defaults (Shorts / Reels)

- **Hook (`0.0s – 3.5s`):** Start immediately on the first spoken word; display a crisp 4–6 word top callout (`size: 62–68`, `#ffffff`, `stroke_color: "#000000"`, `stroke_width: 6`, `shadow: true`).
- **Speaker Zooms:** Keyframe `scale` gently across every turn (`108→120` on long explanations, `112→124` on jokes/analogies, `114→128` on punchlines) so the frame never feels dead.
- **Transitions:** `zoom_blur` (`0.18s–0.22s`) or `whip` (`0.15s–0.20s`) on energetic speaker turns; `cross_dissolve` (`0.25s`) for calmer podcast pacing.
- **Arabic / RTL Text:** FilmCraft shapes RTL Arabic cleanly with standard fonts; avoid color emojis unless visually verified in `render_frame` (monochrome or missing glyphs can render as boxes).
- **Audio Chain (Final Export):** `speech_enhance` + `denoise` (`amount: 20–30` for café/indoor ambience) + `loudness_lufs: -14`.

---

## Helper Scripts & References

- [references/capabilities-and-setup.md](./references/capabilities-and-setup.md) — Machine-wide setup, env vars, MCP configs for all clients, and troubleshooting.
- [examples/edit_plan.example.json](./examples/edit_plan.example.json) — Annotated 2-speaker montage plan template.
- [scripts/transcribe.mjs](./scripts/transcribe.mjs) — Local Whisper stdio runner (JSON + SRT).
- [scripts/make_proxy.mjs](./scripts/make_proxy.mjs) — FFmpeg low-res proxy generator for fast drafts.
- [scripts/render_montage.mjs](./scripts/render_montage.mjs) — FilmCraft stdio runner supporting `--mode draft` and `--mode final`.
- [scripts/align_srt.mjs](./scripts/align_srt.mjs) — Syncs raw transcript JSON into a cut-aligned `.srt`.
