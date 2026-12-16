<#
.SYNOPSIS
  From-scratch Windows machine bootstrap for the local-video-montage skill and its shared MCP servers.

.DESCRIPTION
  1. Verifies Node.js >= 20, Git, FFmpeg, and FilmCraft (filmcraft-cli.exe).
  2. Clones and builds jhonsu01/filmcraft-mcp-server into ~\mcp-servers\filmcraft-mcp-server.
  3. Downloads OrihuelaConde/local-whisper-mcp (win-x64) into ~\mcp-servers\local-whisper-mcp.
  4. Pre-downloads the default Whisper model (large-v3-turbo-q8_0).
  5. Installs the local-video-montage skill into ~\.agents\skills\local-video-montage and links it
     across Claude Code, Codex, Cursor, and OpenCode via directory junctions.
  6. Registers filmcraft and local-whisper MCP servers across Antigravity, Claude Code, Codex,
     Cursor, and OpenCode (non-destructive merge).
#>
[CmdletBinding()]
param(
  [string]$McpRoot = (Join-Path $env:USERPROFILE "mcp-servers"),
  [string]$WhisperVersion = "1.2.0",
  [string]$WhisperModel = "large-v3-turbo-q8_0",
  [string]$AllowedRoots = "",
  [switch]$SkipModelDownload,
  [switch]$SkipMasriSkill
)

$ErrorActionPreference = "Stop"

function Write-Step($msg) { Write-Host "`n==> $msg" -ForegroundColor Cyan }
function Write-Warn($msg) { Write-Host "  [WARN] $msg" -ForegroundColor Yellow }
function Write-Ok($msg)   { Write-Host "  [OK] $msg" -ForegroundColor Green }

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot  = Split-Path -Parent $ScriptDir
$SkillSrc  = Join-Path $RepoRoot "skills\local-video-montage"

if (-not (Test-Path (Join-Path $SkillSrc "SKILL.md"))) {
  throw "Could not find skills\local-video-montage\SKILL.md relative to $ScriptDir"
}

# Compute default AllowedRoots covering user home + all local fixed drives
if (-not $AllowedRoots) {
  $drives = Get-PSDrive -PSProvider FileSystem | Where-Object { $_.Root -match '^[A-Z]:\\$' } | Select-Object -ExpandProperty Root
  $rootsList = @($env:USERPROFILE) + ($drives | Where-Object { $_ -ne "C:\" })
  $AllowedRoots = ($rootsList | Select-Object -Unique) -join ";"
}

Write-Step "1. Checking prerequisites (Node.js >= 20, Git, FFmpeg, FilmCraft)"
$nodeVer = (node -v 2>$null)
if (-not $nodeVer) { throw "Node.js >= 20 is required. Install with: winget install OpenJS.NodeJS.LTS" }
$nodeMajor = [int](($nodeVer -replace '^v', '').Split('.')[0])
if ($nodeMajor -lt 20) { throw "Node.js $nodeVer found, but >= 20 is required." }
Write-Ok "Node.js $nodeVer"

if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  throw "Git is required. Install with: winget install Git.Git"
}
Write-Ok (git --version)

# Check FFmpeg (PATH or WinGet)
$ffmpegFound = [bool](Get-Command ffmpeg -ErrorAction SilentlyContinue)
if (-not $ffmpegFound) {
  $wingetFfmpeg = Get-ChildItem -Path "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\Gyan.FFmpeg*" -Recurse -Filter "ffmpeg.exe" -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($wingetFfmpeg) { $ffmpegFound = $true; Write-Ok "FFmpeg found in WinGet: $($wingetFfmpeg.FullName)" }
} else {
  Write-Ok "FFmpeg found on PATH"
}
if (-not $ffmpegFound) {
  Write-Warn "FFmpeg not found. Attempting 'winget install Gyan.FFmpeg'..."
  if (Get-Command winget -ErrorAction SilentlyContinue) {
    winget install --id Gyan.FFmpeg -e --accept-package-agreements --accept-source-agreements
  } else {
    Write-Warn "Install FFmpeg manually so local-whisper-mcp can transcribe MP4/MOV/MKV directly."
  }
}

# Check FilmCraft
$filmcraftDirs = @(
  "C:\Program Files\FilmCraft",
  "C:\Program Files\ArtCraft\FilmCraft",
  "$env:LOCALAPPDATA\Programs\FilmCraft"
)
$filmcraftCli = $null
foreach ($d in $filmcraftDirs) {
  $cand = Join-Path $d "filmcraft-cli.exe"
  if (Test-Path $cand) { $filmcraftCli = $cand; break }
}
if (-not $filmcraftCli -and (Get-Command filmcraft-cli -ErrorAction SilentlyContinue)) {
  $filmcraftCli = (Get-Command filmcraft-cli).Source
}
if ($filmcraftCli) {
  Write-Ok "FilmCraft CLI: $(& $filmcraftCli --version)"
} else {
  Write-Warn "filmcraft-cli.exe not found in standard folders. Download FilmCraft from https://github.com/storytold/filmcraft/releases"
}

New-Item -ItemType Directory -Force -Path $McpRoot | Out-Null

Write-Step "2. Installing / updating filmcraft-mcp-server in $McpRoot\filmcraft-mcp-server"
$fcDir = Join-Path $McpRoot "filmcraft-mcp-server"
if (-not (Test-Path $fcDir)) {
  git clone https://github.com/jhonsu01/filmcraft-mcp-server.git $fcDir
} else {
  git -C $fcDir pull --ff-only
}
Push-Location $fcDir
npm install
npm run build
Pop-Location
$fcBundle = Join-Path $fcDir "dist\bundle.cjs"
if (-not (Test-Path $fcBundle)) { throw "Build failed: $fcBundle not found." }
Write-Ok "Built $fcBundle"

Write-Step "3. Installing local-whisper-mcp v$WhisperVersion in $McpRoot\local-whisper-mcp"
$lwDir = Join-Path $McpRoot "local-whisper-mcp"
$lwExe = Join-Path $lwDir "local-whisper-mcp.exe"
if (-not (Test-Path $lwExe)) {
  New-Item -ItemType Directory -Force -Path $lwDir | Out-Null
  $zipUrl = "https://github.com/OrihuelaConde/local-whisper-mcp/releases/download/v$WhisperVersion/local-whisper-mcp-$WhisperVersion-win-x64.zip"
  $tmpZip = Join-Path $env:TEMP "local-whisper-mcp-$WhisperVersion-win-x64.zip"
  curl.exe -sL -o $tmpZip $zipUrl
  Expand-Archive -Path $tmpZip -DestinationPath $lwDir -Force
  Remove-Item $tmpZip -Force
}
Write-Ok "Installed $lwExe"

if (-not $SkipModelDownload) {
  Write-Step "4. Ensuring Whisper model '$WhisperModel' is cached"
  & $lwExe download $WhisperModel
  Write-Ok "Model '$WhisperModel' ready"
}

Write-Step "5. Installing local-video-montage skill across agent ecosystems"
$canonicalSkill = Join-Path $env:USERPROFILE ".agents\skills\local-video-montage"
New-Item -ItemType Directory -Force -Path (Split-Path $canonicalSkill) | Out-Null
if ((Resolve-Path $SkillSrc).Path -ne $canonicalSkill) {
  if (Test-Path $canonicalSkill) { Remove-Item $canonicalSkill -Recurse -Force }
  Copy-Item -Path $SkillSrc -Destination $canonicalSkill -Recurse -Force
}
Write-Ok "Canonical skill installed at $canonicalSkill"

$skillParents = @(
  (Join-Path $env:USERPROFILE ".claude\skills"),
  (Join-Path $env:USERPROFILE ".codex\skills"),
  (Join-Path $env:USERPROFILE ".cursor\skills"),
  (Join-Path $env:USERPROFILE ".config\opencode\skills")
)
foreach ($parent in $skillParents) {
  if (Test-Path (Split-Path $parent)) {
    New-Item -ItemType Directory -Force -Path $parent | Out-Null
    $linkPath = Join-Path $parent "local-video-montage"
    if (-not (Test-Path $linkPath)) {
      cmd /c mklink /J "$linkPath" "$canonicalSkill" | Out-Null
    }
    Write-Ok "Linked $linkPath -> $canonicalSkill"
  }
}

if (-not $SkipMasriSkill) {
  Write-Step "5b. Installing companion masri-writing skill (Egyptian Arabic ASR cleanup & captions)"
  $masriRepo = Join-Path $McpRoot "masri-writing-skill"
  if (-not (Test-Path $masriRepo)) {
    git clone https://github.com/7ozzam/masri-writing-skill.git $masriRepo
  } else {
    git -C $masriRepo pull --ff-only
  }
  $masriSrc = Join-Path $masriRepo "skills\masri-writing"
  $canonicalMasri = Join-Path $env:USERPROFILE ".agents\skills\masri-writing"
  if (Test-Path (Join-Path $masriSrc "SKILL.md")) {
    if (Test-Path $canonicalMasri) { Remove-Item $canonicalMasri -Recurse -Force }
    Copy-Item -Path $masriSrc -Destination $canonicalMasri -Recurse -Force
    Write-Ok "Canonical masri-writing installed at $canonicalMasri"
    foreach ($parent in $skillParents) {
      if (Test-Path (Split-Path $parent)) {
        New-Item -ItemType Directory -Force -Path $parent | Out-Null
        $linkPath = Join-Path $parent "masri-writing"
        if (-not (Test-Path $linkPath)) {
          cmd /c mklink /J "$linkPath" "$canonicalMasri" | Out-Null
        }
        Write-Ok "Linked $linkPath -> $canonicalMasri"
      }
    }
  }
}

Write-Step "6. Registering shared MCP servers across installed clients"
$mergeJs = @'
const fs = require("fs");
const path = require("path");
const [fcBundle, lwExe, allowedRoots, home] = process.argv.slice(2);

const standardEntry = {
  filmcraft: { command: "node", args: [fcBundle] },
  "local-whisper": { command: lwExe, env: { LOCAL_WHISPER_ALLOWED_ROOTS: allowedRoots } }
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

// Antigravity
for (const p of [
  path.join(home, ".gemini", "antigravity", "mcp_config.json"),
  path.join(home, ".gemini", "config", "mcp_config.json")
]) {
  if (mergeMcpJson(p, true)) console.log("  [OK] Updated " + p);
}

// Claude Code
const claudeJson = path.join(home, ".claude.json");
if (mergeMcpJson(claudeJson, false)) console.log("  [OK] Updated " + claudeJson);

// Cursor
const cursorMcp = path.join(home, ".cursor", "mcp.json");
if (mergeMcpJson(cursorMcp, true)) console.log("  [OK] Updated " + cursorMcp);

// OpenCode
const opencodeCfg = path.join(home, ".config", "opencode", "opencode.jsonc");
if (fs.existsSync(opencodeCfg)) {
  try {
    const data = JSON.parse(fs.readFileSync(opencodeCfg, "utf8"));
    data.mcp = data.mcp || {};
    data.mcp.servers = data.mcp.servers || {};
    data.mcp.servers.filmcraft = { type: "local", command: ["node", fcBundle] };
    data.mcp.servers["local-whisper"] = {
      type: "local",
      command: [lwExe],
      environment: { LOCAL_WHISPER_ALLOWED_ROOTS: allowedRoots }
    };
    fs.writeFileSync(opencodeCfg, JSON.stringify(data, null, 2) + "\n", "utf8");
    console.log("  [OK] Updated " + opencodeCfg);
  } catch (e) {
    console.warn("  [WARN] Could not auto-merge opencode.jsonc (may contain comments); add mcp.servers manually.");
  }
}

// Codex config.toml
const codexToml = path.join(home, ".codex", "config.toml");
if (fs.existsSync(codexToml)) {
  let raw = fs.readFileSync(codexToml, "utf8");
  let changed = false;
  if (!raw.includes("[mcp_servers.filmcraft]")) {
    raw += `\n[mcp_servers.filmcraft]\ncommand = "node"\nargs = ['${fcBundle}']\n`;
    changed = true;
  }
  if (!raw.includes("[mcp_servers.local-whisper]")) {
    raw += `\n[mcp_servers.local-whisper]\ncommand = '${lwExe}'\nargs = []\n\n[mcp_servers.local-whisper.env]\nLOCAL_WHISPER_ALLOWED_ROOTS = '${allowedRoots}'\n`;
    changed = true;
  }
  if (changed) {
    fs.writeFileSync(codexToml, raw, "utf8");
    console.log("  [OK] Updated " + codexToml);
  } else {
    console.log("  [OK] Already present in " + codexToml);
  }
}
'@
node -e $mergeJs $fcBundle $lwExe $AllowedRoots $env:USERPROFILE

Write-Step "Done! Restart or refresh MCP Servers in your AI client to start using filmcraft, local-whisper, and local-video-montage."
