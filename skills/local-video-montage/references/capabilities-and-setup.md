# Capabilities, Installation & Cross-Client Setup

This framework is designed to run **system-wide** (not locked to a single AI IDE or agent). Install the MCP servers and binaries once in shared user/system directories so **Antigravity**, **Claude Code**, **Claude Desktop**, **Codex**, **Cursor**, or plain CLI scripts can all share them.

---

## 1. Required System Capabilities

| Component | Minimum / Recommended | Notes |
| :--- | :--- | :--- |
| **OS** | Windows 10/11 (x64), macOS 11+, or Linux (x64/arm64) | Verified on Windows 11 x64 |
| **GPU** | Vulkan-capable GPU (e.g., NVIDIA RTX / AMD / Intel) or Apple Silicon | 8 GB+ VRAM recommended for `large-v3-turbo-q8_0` / `large-v3`; falls back to CPU automatically |
| **Node.js** | ≥ 20 | Runs `filmcraft-mcp-server` and the helper scripts in `scripts/` |
| **FFmpeg** | 6.x / 7.x+ | Required by `local-whisper-mcp` for MP4/MOV/MKV/M4A/FLAC and by `make_proxy.mjs` |
| **FilmCraft** | ≥ 0.21.0 (`filmcraft-cli` + desktop app) | Open-source Rust video engine ([storytold/filmcraft](https://github.com/storytold/filmcraft/releases)) |
| **FilmCraft MCP** | `jhonsu01/filmcraft-mcp-server` (`dist/bundle.cjs`) | 11 stdio tools driving `filmcraft-cli` |
| **Local Whisper MCP** | `OrihuelaConde/local-whisper-mcp` (≥ v1.2.0) | Single native binary with Vulkan/Metal/CPU `whisper.cpp` runtimes |
| **Masri Writing Skill** *(optional, for Egyptian Arabic)* | [`7ozzam/masri-writing-skill`](https://github.com/7ozzam/masri-writing-skill) | Pre-ASR hints, phonetic ASR transcript repair, mobile captions, and punchy Egyptian hooks |

---

## 2. Shared Machine-Wide Installation (Windows Example)

Keep shared MCP servers in a neutral user directory such as `C:\Users\<user>\mcp-servers\` (or `~/mcp-servers/` on macOS/Linux):

### A. FilmCraft & `filmcraft-mcp-server`
1. Install **FilmCraft** from [storytold/filmcraft/releases](https://github.com/storytold/filmcraft/releases).
   - Standard Windows paths auto-detected: `C:\Program Files\FilmCraft`, `C:\Program Files\ArtCraft\FilmCraft`, `%LOCALAPPDATA%\Programs\FilmCraft`, or `PATH`.
   - Custom path: set env var `FILMCRAFT_DIR` or `FILMCRAFT_CLI`.
2. Clone & build `filmcraft-mcp-server` in the shared folder:
   ```bash
   git clone https://github.com/jhonsu01/filmcraft-mcp-server.git ~/mcp-servers/filmcraft-mcp-server
   cd ~/mcp-servers/filmcraft-mcp-server
   npm install
   npm run build
   # Produces: dist/bundle.cjs
   ```

### B. `local-whisper-mcp`
1. Download the platform zip/tar.gz from [OrihuelaConde/local-whisper-mcp/releases/latest](https://github.com/OrihuelaConde/local-whisper-mcp/releases/latest) (e.g., `local-whisper-mcp-1.2.0-win-x64.zip`).
2. Extract to `~/mcp-servers/local-whisper-mcp/` so the binary lives at:
   - Windows: `C:\Users\<user>\mcp-servers\local-whisper-mcp\local-whisper-mcp.exe`
   - macOS/Linux: `~/mcp-servers/local-whisper-mcp/local-whisper-mcp`
3. Pre-download your default Whisper model (avoids timeout on first transcription):
   ```bash
   local-whisper-mcp download large-v3-turbo-q8_0
   # Optional higher-accuracy multilingual/dialect model (~3 GB):
   local-whisper-mcp download large-v3
   ```
   Models are stored in `~/.local-whisper-mcp/models`.

### C. FFmpeg
- **Windows:** `winget install Gyan.FFmpeg` (automatically detected by `local-whisper-mcp` even if not yet on `PATH`, or add its `bin\` folder to `PATH`).
- **macOS:** `brew install ffmpeg`
- **Linux:** `sudo apt install ffmpeg`

---

## 3. Environment Variables

### Helper Script Overrides
The scripts in `scripts/` look in these defaults and can be overridden via environment variables on any machine:
- `FILMCRAFT_MCP_BUNDLE` — Path to `filmcraft-mcp-server/dist/bundle.cjs` (default: `~/mcp-servers/filmcraft-mcp-server/dist/bundle.cjs`)
- `LOCAL_WHISPER_BIN` — Path to `local-whisper-mcp` executable (default: `~/mcp-servers/local-whisper-mcp/local-whisper-mcp(.exe)`)
- `LOCAL_WHISPER_ALLOWED_ROOTS` — Semicolon-separated (Windows) or colon-separated (Unix) folders/drives Local Whisper may read (e.g., `C:\Users\<user>;D:\;E:\`)
- `FFMPEG_BIN` — Path to `ffmpeg` executable (default: auto-detects `PATH` + WinGet/Scoop/Choco)

### Local Whisper MCP Settings
| Variable | Recommended Value | Purpose |
| :--- | :--- | :--- |
| `LOCAL_WHISPER_ALLOWED_ROOTS` | `C:\Users\<user>;D:\;E:\` | Allow reading media across all local drives |
| `LOCAL_WHISPER_MODEL` | `large-v3-turbo-q8_0` | Fast GPU default (~10s for 4 min audio on RTX 3070 Ti) |
| `LOCAL_WHISPER_LANGUAGE` | `auto` (override per call with `ar`, `en`, etc.) | Keeps server flexible across languages |
| `LOCAL_WHISPER_IDLE_MINUTES` | `5` | Automatically frees GPU VRAM after idle period |

---

## 4. Registering Across AI Clients

### Antigravity / Standard `mcp_config.json`
File: `~/.gemini/antigravity/mcp_config.json` (or `~/.gemini/config/mcp_config.json`)
```json
{
  "mcpServers": {
    "filmcraft": {
      "command": "node",
      "args": ["C:\\Users\\<user>\\mcp-servers\\filmcraft-mcp-server\\dist\\bundle.cjs"]
    },
    "local-whisper": {
      "command": "C:\\Users\\<user>\\mcp-servers\\local-whisper-mcp\\local-whisper-mcp.exe",
      "env": {
        "LOCAL_WHISPER_ALLOWED_ROOTS": "C:\\Users\\<user>;D:\\;E:\\"
      }
    }
  }
}
```

### Claude Code
```bash
claude mcp add filmcraft -- node "$HOME/mcp-servers/filmcraft-mcp-server/dist/bundle.cjs"
claude mcp add local-whisper -e LOCAL_WHISPER_ALLOWED_ROOTS="$HOME;D:\;E:\" -- "$HOME/mcp-servers/local-whisper-mcp/local-whisper-mcp.exe"
```

### Codex (`~/.codex/config.toml`)
```toml
[mcp_servers.filmcraft]
command = "node"
args = ["C:\\Users\\<user>\\mcp-servers\\filmcraft-mcp-server\\dist\\bundle.cjs"]

[mcp_servers.local-whisper]
command = "C:\\Users\\<user>\\mcp-servers\\local-whisper-mcp\\local-whisper-mcp.exe"
[mcp_servers.local-whisper.env]
LOCAL_WHISPER_ALLOWED_ROOTS = "C:\\Users\\<user>;D:\\;E:\\"
```

### Cursor (`~/.cursor/mcp.json`)
```json
{
  "mcpServers": {
    "filmcraft": {
      "command": "node",
      "args": ["C:\\Users\\<user>\\mcp-servers\\filmcraft-mcp-server\\dist\\bundle.cjs"]
    },
    "local-whisper": {
      "command": "C:\\Users\\<user>\\mcp-servers\\local-whisper-mcp\\local-whisper-mcp.exe",
      "env": {
        "LOCAL_WHISPER_ALLOWED_ROOTS": "C:\\Users\\<user>;D:\\;E:\\"
      }
    }
  }
}
```

### OpenCode (`~/.config/opencode/opencode.jsonc`)
```json
{
  "mcp": {
    "servers": {
      "filmcraft": {
        "type": "local",
        "command": ["node", "C:\\Users\\<user>\\mcp-servers\\filmcraft-mcp-server\\dist\\bundle.cjs"]
      },
      "local-whisper": {
        "type": "local",
        "command": ["C:\\Users\\<user>\\mcp-servers\\local-whisper-mcp\\local-whisper-mcp.exe"],
        "environment": {
          "LOCAL_WHISPER_ALLOWED_ROOTS": "C:\\Users\\<user>;D:\\;E:\\"
        }
      }
    }
  }
}
```

### Sharing This Skill Across All Agents (Single Source of Truth)
Store the canonical skill in `~/.agents/skills/local-video-montage` (auto-discovered by Antigravity and `.agents`-compatible tools) and create directory junctions/symlinks to it in:
- `~/.claude/skills/local-video-montage` (Claude Code)
- `~/.codex/skills/local-video-montage` (Codex)
- `~/.cursor/skills/local-video-montage` (Cursor)
- `~/.config/opencode/skills/local-video-montage` (OpenCode)

---

## 5. Known Gotchas & Troubleshooting

1. **MCP tool call times out after 3 minutes on 4K 60fps renders:**
   - FilmCraft's headless CLI continues rendering, but the MCP host drops the response.
   - **Fix:** Use `scripts/render_montage.mjs` (invokes `bundle.cjs` over stdio directly with no 3-minute timeout), and iterate using `--mode draft` or a low-res proxy.
2. **Black border when using `width: 540, height: 960` on rotated 4K footage:**
   - FilmCraft's `edit_video` keeps the source sequence dimensions (`3840×2160`) and scales differently when `preset` is omitted.
   - **Fix:** Keep `preset: "Social Vertical 1080×1920"` (or generate a pre-rotated FFmpeg proxy first with `scripts/make_proxy.mjs`). Always verify with `render_frame`.
3. **Speaker framing reversed or off-center:**
   - Never assume Speaker 1 is on the left or right from transcript text alone. Render frames 1–2 seconds into the first two speaker turns and visually check who is talking.
4. **Local Whisper says "model is still downloading":**
   - Killing the stdio process cancels the background download. Always run `local-whisper-mcp download <model>` synchronously once before transcribing.
5. **Egyptian Arabic / dialect accuracy tips:**
   - Run `scripts/transcribe.mjs "<video>" --preset egyptian --hints "..."` — this applies FFmpeg speech pre-cleaning (`--clean-audio`), sets `--lang ar`, and uses the full `large-v3` model.
   - Pass 5–8 short `--hints` (speaker names, topic nouns, tricky dialect words, and English loanwords) so Whisper avoids common phonetic misses.
   - Run the **`masri-writing`** skill (`references/transcript-and-captions.md`) on the raw `.transcript.json` to repair phonetic confusions (`البوسة→البوصة`, `داهت→تاهت`, `بالزبط→بالظبط`, word-boundary splits) into `.transcript.cleaned.json` while keeping exact timestamps and authentic spoken Egyptian.
   - If you ever need specialized fine-tuned Hugging Face Egyptian Arabic Whisper models, `faster-whisper` (Python + CTranslate2 CUDA) can be plugged in as an alternate transcription backend producing the exact same `{ language, duration, segments: [{ start, end, text }] }` JSON schema consumed by `align_srt.mjs`.
