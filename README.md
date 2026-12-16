![Local Video Montage — Agent Skill (FilmCraft · Local Whisper · FFmpeg)](assets/cover.jpg)

# Local Video Montage Skill

An open-source, agent-agnostic [Agent Skill](https://agentskills.io/specification) and local editing framework for turning raw video footage into polished Shorts, Reels, or edited montages **100% locally** using **FilmCraft MCP**, **Local Whisper MCP**, and **FFmpeg**.

Works across **Antigravity**, **Claude Code**, **Claude Desktop**, **Codex**, **Cursor**, and **OpenCode** — sharing a single machine-wide installation of the MCP servers and skill files.

## What It Does

- **Local GPU transcription + dialect polish (`local-whisper-mcp` + [`masri-writing`](https://github.com/7ozzam/masri-writing-skill)):** Pre-cleans noisy speech audio with FFmpeg (`--clean-audio`), transcribes on GPU (`large-v3-turbo-q8_0` or full `large-v3`), and pairs with `masri-writing` to repair Egyptian Arabic ASR phonetic errors, wrap mobile SRT captions (`--max-chars 38`), and write punchy Egyptian hooks while preserving exact timestamps.
- **Visual inspection & take selection:** Audits raw footage (`get_media_info` + `render_frame`) to catch sideways rotation, map speakers accurately, discard false starts/banter, and build a beat-by-beat cut plan.
- **Dynamic speaker-focused montage (`filmcraft-mcp-server`):** Calibrates per-speaker framing (no cropped faces or empty walls), adds slow keyframed zoom-ins, snappy transitions (`zoom_blur`, `whip`, `cross_dissolve`), RTL/Arabic beat callouts, Lumetri color looks, and audio cleanup (`speech_enhance`, `denoise`, `-14 LUFS`).
- **Fast draft-first, final-export-once workflow:** Iterates fast with `--mode draft` (or FFmpeg low-res proxies), visually verifies frames, syncs `.srt` captions to the cut timeline, then renders full-quality `.mp4` + editable `.fcproj` & `.fcpxml` timelines via `--mode final`.

---

## Share This With Your Agent

> Install and use the `local-video-montage` skill from https://github.com/7ozzam/local-video-montage-skill. Follow `skills/local-video-montage/SKILL.md` and `skills/local-video-montage/references/capabilities-and-setup.md` to verify capabilities first, then run the draft-first workflow on my footage.

---

## Quick Start From Scratch (New Machine)

### 1. Install Required System Tools

Install these once on your machine (not tied to any single AI editor):

| Tool | Windows | macOS | Linux (Debian/Ubuntu) |
| :--- | :--- | :--- | :--- |
| **Node.js ≥ 20** | `winget install OpenJS.NodeJS.LTS` | `brew install node` | `curl -fsSL https://deb.nodesource.com/setup_22.x \| sudo -E bash - && sudo apt install -y nodejs` |
| **Git** | `winget install Git.Git` | `xcode-select --install` | `sudo apt install -y git` |
| **FFmpeg** | `winget install Gyan.FFmpeg` | `brew install ffmpeg` | `sudo apt install -y ffmpeg` |
| **FilmCraft** (`filmcraft-cli` + app) | Download MSI/zip from [storytold/filmcraft/releases](https://github.com/storytold/filmcraft/releases) | Download `.dmg` **and** `filmcraft-cli-*-macos-universal.zip` (move `filmcraft-cli` to `/usr/local/bin`) | Download `.deb`, `.rpm`, or `.tar.gz` (not AppImage/Flatpak, which omit `filmcraft-cli`) |

---

### 2. Run the Automated Machine Bootstrap (Recommended)

Clones and builds `filmcraft-mcp-server`, downloads `local-whisper-mcp`, pre-downloads `ggml-large-v3-turbo-q8_0.bin`, links the skill into Antigravity / Claude Code / Codex / Cursor / OpenCode, and registers both MCP servers safely in every installed client's config.

#### Windows (PowerShell)
```powershell
git clone https://github.com/7ozzam/local-video-montage-skill.git "$env:USERPROFILE\mcp-servers\local-video-montage-skill"
powershell -ExecutionPolicy Bypass -File "$env:USERPROFILE\mcp-servers\local-video-montage-skill\bootstrap\setup-windows.ps1"
```

Optional flags:
- `-AllowedRoots "C:\Users\$env:USERNAME;D:\;E:\"` — drives/folders Local Whisper is allowed to read (defaults to all local filesystem drives + user home).
- `-WhisperModel "large-v3"` — pre-download a different Whisper model (default: `large-v3-turbo-q8_0`).
- `-SkipModelDownload` — skip the model download during setup (it will download on first run).
- `-SkipMasriSkill` — skip installing the companion [`masri-writing`](https://github.com/7ozzam/masri-writing-skill) skill (installed by default across all 5 agent ecosystems for Egyptian Arabic transcript cleanup & hooks).

#### macOS / Linux (Bash)
```bash
git clone https://github.com/7ozzam/local-video-montage-skill.git "$HOME/mcp-servers/local-video-montage-skill"
bash "$HOME/mcp-servers/local-video-montage-skill/bootstrap/setup-unix.sh"
```

Optional environment overrides:
- `WHISPER_MODEL=large-v3` (default: `large-v3-turbo-q8_0`)
- `LOCAL_WHISPER_ALLOWED_ROOTS="$HOME:/Volumes"` (default: `$HOME`)
- `SKIP_MODEL_DOWNLOAD=1`

---

### 3. Or Install Just the Skill via Skills CLI

If you already have FilmCraft, FFmpeg, and the MCP servers installed:

```bash
npx skills add 7ozzam/local-video-montage-skill --skill local-video-montage --global
```

You can target specific clients with `--agent claude-code`, `--agent codex`, `--agent cursor`, etc., or inspect skills first with:

```bash
npx skills add 7ozzam/local-video-montage-skill --list
```

---

### 4. Manual MCP Registration (Reference)

If you prefer registering the shared servers (`~/mcp-servers/...`) by hand, see full configs for **Antigravity**, **Claude Code**, **Codex**, **Cursor**, and **OpenCode** in [`skills/local-video-montage/references/capabilities-and-setup.md`](skills/local-video-montage/references/capabilities-and-setup.md).

---

## Verify Installation

After setup (and refreshing MCP servers in your AI client), verify both servers respond cleanly:

```powershell
# FilmCraft CLI
filmcraft-cli --version

# Local Whisper MCP + GPU + FFmpeg check
node -e '
const { spawn } = require("child_process");
const os = require("os"), path = require("path");
const bin = path.join(os.homedir(), "mcp-servers", "local-whisper-mcp", process.platform === "win32" ? "local-whisper-mcp.exe" : "local-whisper-mcp");
const p = spawn(bin, [], { stdio: ["pipe", "pipe", "inherit"] });
let b = "";
p.stdout.on("data", d => {
  b += d;
  for (const l of b.split("\n")) {
    if (!l.trim()) continue;
    const m = JSON.parse(l);
    if (m.id === 1) {
      p.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
      p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "status", arguments: {} } }) + "\n");
    } else if (m.id === 2) { console.log(m.result.content[0].text); p.kill(); process.exit(0); }
  }
});
p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "check", version: "1.0" } } }) + "\n");
'
```

Confirm:
- `availableRuntimes` includes `Vulkan` (Windows/Linux) or `Metal` (Apple Silicon)
- `ffmpeg: true`
- `allowedRoots` includes the drives where your raw footage lives

---

## Try It

> Use `local-video-montage` on `E:\Videos\episode_01.mp4`. Transcribe in Egyptian Arabic (`ar`), find the clean take, verify who speaks first, and build a fast draft 9:16 montage with speaker-focused framing, slow zooms, `zoom_blur` transitions, and Arabic beat titles before we do the final export.

---

## Repository Structure

```text
local-video-montage-skill/
├── LICENSE
├── README.md
├── bootstrap/
│   ├── setup-windows.ps1        # Full Windows machine bootstrap + multi-client MCP/skill wiring
│   └── setup-unix.sh            # Full macOS/Linux machine bootstrap + multi-client MCP/skill wiring
└── skills/
    └── local-video-montage/
        ├── SKILL.md             # 7-phase local video montage playbook
        ├── examples/
        │   └── edit_plan.example.json
        ├── references/
        │   └── capabilities-and-setup.md
        └── scripts/
            ├── transcribe.mjs   # Local Whisper stdio runner (JSON + SRT)
            ├── make_proxy.mjs   # FFmpeg low-res proxy generator for fast drafts
            ├── render_montage.mjs # FilmCraft stdio runner (--mode draft | --mode final)
            └── align_srt.mjs    # Cut-timeline SRT synchronizer
```

## License

[MIT](LICENSE)
