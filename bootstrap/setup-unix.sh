#!/usr/bin/env bash
# From-scratch macOS / Linux machine bootstrap for the local-video-montage skill
# and its shared MCP servers (filmcraft-mcp-server + local-whisper-mcp).
set -euo pipefail

MCP_ROOT="${MCP_ROOT:-$HOME/mcp-servers}"
WHISPER_VERSION="${WHISPER_VERSION:-1.2.0}"
WHISPER_MODEL="${WHISPER_MODEL:-large-v3-turbo-q8_0}"
ALLOWED_ROOTS="${LOCAL_WHISPER_ALLOWED_ROOTS:-$HOME}"
SKIP_MODEL_DOWNLOAD="${SKIP_MODEL_DOWNLOAD:-0}"
SKIP_MASRI_SKILL="${SKIP_MASRI_SKILL:-0}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
SKILL_SRC="$REPO_ROOT/skills/local-video-montage"

step() { printf "\n==> %s\n" "$1"; }
ok()   { printf "  [OK] %s\n" "$1"; }
warn() { printf "  [WARN] %s\n" "$1"; }

step "1. Checking prerequisites (Node.js >= 20, Git, FFmpeg, FilmCraft)"
command -v node >/dev/null || { echo "Node.js >= 20 is required."; exit 1; }
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 20 ] || { echo "Node.js >= 20 required (found $(node -v))."; exit 1; }
ok "Node.js $(node -v)"

command -v git >/dev/null || { echo "Git is required."; exit 1; }
ok "$(git --version)"

if command -v ffmpeg >/dev/null; then
  ok "FFmpeg found: $(command -v ffmpeg)"
else
  warn "FFmpeg not found. Install it (brew install ffmpeg / sudo apt install ffmpeg) so local-whisper-mcp can read MP4/MOV/MKV directly."
fi

if command -v filmcraft-cli >/dev/null; then
  ok "FilmCraft CLI: $(filmcraft-cli --version)"
else
  warn "filmcraft-cli not found on PATH. Install FilmCraft from https://github.com/storytold/filmcraft/releases"
fi

mkdir -p "$MCP_ROOT"

step "2. Installing / building filmcraft-mcp-server"
FC_DIR="$MCP_ROOT/filmcraft-mcp-server"
if [ ! -d "$FC_DIR" ]; then
  git clone https://github.com/jhonsu01/filmcraft-mcp-server.git "$FC_DIR"
else
  git -C "$FC_DIR" pull --ff-only
fi
(cd "$FC_DIR" && npm install && npm run build)
FC_BUNDLE="$FC_DIR/dist/bundle.cjs"
ok "Built $FC_BUNDLE"

step "3. Installing local-whisper-mcp v$WHISPER_VERSION"
LW_DIR="$MCP_ROOT/local-whisper-mcp"
LW_BIN="$LW_DIR/local-whisper-mcp"
if [ ! -x "$LW_BIN" ]; then
  OS="$(uname -s)"
  ARCH="$(uname -m)"
  case "${OS}:${ARCH}" in
    Darwin:arm64)  ASSET="local-whisper-mcp-${WHISPER_VERSION}-osx-arm64.tar.gz" ;;
    Darwin:x86_64) ASSET="local-whisper-mcp-${WHISPER_VERSION}-osx-x64.tar.gz" ;;
    Linux:x86_64)  ASSET="local-whisper-mcp-${WHISPER_VERSION}-linux-x64.tar.gz" ;;
    Linux:aarch64) ASSET="local-whisper-mcp-${WHISPER_VERSION}-linux-arm64.tar.gz" ;;
    *) echo "Unsupported platform: ${OS} ${ARCH}"; exit 1 ;;
  esac
  mkdir -p "$LW_DIR"
  TMP_TGZ="$(mktemp)"
  curl -fsSL -o "$TMP_TGZ" "https://github.com/OrihuelaConde/local-whisper-mcp/releases/download/v${WHISPER_VERSION}/${ASSET}"
  tar -xzf "$TMP_TGZ" -C "$LW_DIR"
  rm -f "$TMP_TGZ"
  chmod +x "$LW_BIN"
  if [ "$OS" = "Darwin" ]; then
    xattr -dr com.apple.quarantine "$LW_DIR" 2>/dev/null || true
  fi
fi
ok "Installed $LW_BIN"

if [ "$SKIP_MODEL_DOWNLOAD" != "1" ]; then
  step "4. Ensuring Whisper model '$WHISPER_MODEL' is cached"
  "$LW_BIN" download "$WHISPER_MODEL"
  ok "Model '$WHISPER_MODEL' ready"
fi

step "5. Installing local-video-montage skill across agent ecosystems"
CANONICAL="$HOME/.agents/skills/local-video-montage"
mkdir -p "$(dirname "$CANONICAL")"
rm -rf "$CANONICAL"
cp -R "$SKILL_SRC" "$CANONICAL"
ok "Canonical skill installed at $CANONICAL"

for PARENT in "$HOME/.claude/skills" "$HOME/.codex/skills" "$HOME/.cursor/skills" "$HOME/.config/opencode/skills"; do
  if [ -d "$(dirname "$PARENT")" ]; then
    mkdir -p "$PARENT"
    ln -sfn "$CANONICAL" "$PARENT/local-video-montage"
    ok "Linked $PARENT/local-video-montage -> $CANONICAL"
  fi
done

if [ "$SKIP_MASRI_SKILL" != "1" ]; then
  step "5b. Installing companion masri-writing skill (Egyptian Arabic ASR cleanup & captions)"
  MASRI_REPO="$MCP_ROOT/masri-writing-skill"
  if [ ! -d "$MASRI_REPO" ]; then
    git clone https://github.com/7ozzam/masri-writing-skill.git "$MASRI_REPO"
  else
    git -C "$MASRI_REPO" pull --ff-only
  fi
  CANONICAL_MASRI="$HOME/.agents/skills/masri-writing"
  rm -rf "$CANONICAL_MASRI"
  cp -R "$MASRI_REPO/skills/masri-writing" "$CANONICAL_MASRI"
  ok "Canonical masri-writing installed at $CANONICAL_MASRI"
  for PARENT in "$HOME/.claude/skills" "$HOME/.codex/skills" "$HOME/.cursor/skills" "$HOME/.config/opencode/skills"; do
    if [ -d "$(dirname "$PARENT")" ]; then
      mkdir -p "$PARENT"
      ln -sfn "$CANONICAL_MASRI" "$PARENT/masri-writing"
      ok "Linked $PARENT/masri-writing -> $CANONICAL_MASRI"
    fi
  done
fi

step "6. Registering shared MCP servers across installed clients"
node - "$FC_BUNDLE" "$LW_BIN" "$ALLOWED_ROOTS" "$HOME" <<'EOF'
const fs = require("fs");
const path = require("path");
const [fcBundle, lwBin, allowedRoots, home] = process.argv.slice(2);

const standardEntry = {
  filmcraft: { command: "node", args: [fcBundle] },
  "local-whisper": { command: lwBin, env: { LOCAL_WHISPER_ALLOWED_ROOTS: allowedRoots } }
};

function mergeMcpJson(filePath, createIfParentExists = false) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(filePath)) {
    if (!createIfParentExists || !fs.existsSync(dir)) return false;
    fs.writeFileSync(filePath, JSON.stringify({ mcpServers: standardEntry }, null, 2) + "\n", "utf8");
    return true;
  }
  const data = JSON.parse(fs.readFileSync(filePath, "utf8"));
  data.mcpServers = { ...(data.mcpServers || {}), ...standardEntry };
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + "\n", "utf8");
  return true;
}

for (const p of [
  path.join(home, ".gemini", "antigravity", "mcp_config.json"),
  path.join(home, ".gemini", "config", "mcp_config.json")
]) {
  if (mergeMcpJson(p, true)) console.log("  [OK] Updated " + p);
}

const claudeJson = path.join(home, ".claude.json");
if (mergeMcpJson(claudeJson, false)) console.log("  [OK] Updated " + claudeJson);

const cursorMcp = path.join(home, ".cursor", "mcp.json");
if (mergeMcpJson(cursorMcp, true)) console.log("  [OK] Updated " + cursorMcp);

const opencodeCfg = path.join(home, ".config", "opencode", "opencode.jsonc");
if (fs.existsSync(opencodeCfg)) {
  try {
    const data = JSON.parse(fs.readFileSync(opencodeCfg, "utf8"));
    data.mcp = data.mcp || {};
    data.mcp.servers = data.mcp.servers || {};
    data.mcp.servers.filmcraft = { type: "local", command: ["node", fcBundle] };
    data.mcp.servers["local-whisper"] = {
      type: "local",
      command: [lwBin],
      environment: { LOCAL_WHISPER_ALLOWED_ROOTS: allowedRoots }
    };
    fs.writeFileSync(opencodeCfg, JSON.stringify(data, null, 2) + "\n", "utf8");
    console.log("  [OK] Updated " + opencodeCfg);
  } catch {
    console.warn("  [WARN] Could not auto-merge opencode.jsonc; add mcp.servers manually.");
  }
}

const codexToml = path.join(home, ".codex", "config.toml");
if (fs.existsSync(codexToml)) {
  let raw = fs.readFileSync(codexToml, "utf8");
  let changed = false;
  if (!raw.includes("[mcp_servers.filmcraft]")) {
    raw += `\n[mcp_servers.filmcraft]\ncommand = "node"\nargs = ["${fcBundle}"]\n`;
    changed = true;
  }
  if (!raw.includes("[mcp_servers.local-whisper]")) {
    raw += `\n[mcp_servers.local-whisper]\ncommand = "${lwBin}"\nargs = []\n\n[mcp_servers.local-whisper.env]\nLOCAL_WHISPER_ALLOWED_ROOTS = "${allowedRoots}"\n`;
    changed = true;
  }
  if (changed) {
    fs.writeFileSync(codexToml, raw, "utf8");
    console.log("  [OK] Updated " + codexToml);
  }
}
EOF

step "Done! Restart or refresh MCP Servers in your AI client to start using filmcraft, local-whisper, and local-video-montage."
