#!/usr/bin/env bash
# Local octo-fiesta test server: real Navidrome + real octo-fiesta, with a fake streaming
# provider (fake-provider.mjs) in place of Tidal. User space only, no Docker.
#
#   harness.sh start   fresh library, users alice (admin) and bob, all services up
#   harness.sh stop    stop everything
#   harness.sh test    start, run the e2e tests, stop
#
# Needs: bash, curl, git, node, ffmpeg, md5sum. Tools are cached in $OCTO_E2E_HOME.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
H="${OCTO_E2E_HOME:-${XDG_CACHE_HOME:-$HOME/.cache}/psysonic-octo-harness}"
S="$H/state"

NAVIDROME_VERSION=0.65.0
DOTNET_SDK_VERSION=9.0.321
OCTO_FIESTA_COMMIT=fe01a582e9fa99aff68658177ab1707eeb82e7e2

ND_PORT="${OCTO_E2E_ND_PORT:-14533}"
FAKE_PORT="${OCTO_E2E_FAKE_PORT:-14534}"
OCTO_PORT="${OCTO_E2E_PORT:-15274}"
ND="http://127.0.0.1:$ND_PORT"
OCTO="http://127.0.0.1:$OCTO_PORT"

log() { printf '[octo-e2e] %s\n' "$*" >&2; }

install_tools() {
  mkdir -p "$H"
  if [[ ! -x "$H/dotnet/dotnet" ]]; then
    log "installing .NET SDK $DOTNET_SDK_VERSION"
    curl -fsSL https://dot.net/v1/dotnet-install.sh -o "$H/dotnet-install.sh"
    bash "$H/dotnet-install.sh" --version "$DOTNET_SDK_VERSION" --install-dir "$H/dotnet" --no-path >/dev/null
  fi
  if [[ ! -x "$H/navidrome-$NAVIDROME_VERSION/navidrome" ]]; then
    log "installing Navidrome $NAVIDROME_VERSION"
    mkdir -p "$H/navidrome-$NAVIDROME_VERSION"
    curl -fsSL "https://github.com/navidrome/navidrome/releases/download/v$NAVIDROME_VERSION/navidrome_${NAVIDROME_VERSION}_linux_amd64.tar.gz" \
      | tar -xz -C "$H/navidrome-$NAVIDROME_VERSION"
  fi
  local of="$H/octo-fiesta-${OCTO_FIESTA_COMMIT:0:7}"
  if [[ ! -f "$of/octo-fiesta.dll" ]]; then
    log "building octo-fiesta ${OCTO_FIESTA_COMMIT:0:7}"
    rm -rf "$H/octo-fiesta-src"
    git clone -q https://github.com/V1ck3s/octo-fiesta "$H/octo-fiesta-src"
    git -C "$H/octo-fiesta-src" checkout -q "$OCTO_FIESTA_COMMIT"
    DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1 "$H/dotnet/dotnet" publish -v q \
      "$H/octo-fiesta-src/octo-fiesta/octo-fiesta.csproj" -c Release -o "$of" >/dev/null
  fi
}

tone() { # tone <file> <hz> <title> <artist> <album> <track>
  ffmpeg -v error -y -f lavfi -i "sine=frequency=$2:duration=20" -ac 2 -ar 44100 \
    -metadata title="$3" -metadata artist="$4" -metadata album_artist="$4" \
    -metadata album="$5" -metadata track="$6" -metadata date=2023 "$1"
}

seed_library() {
  mkdir -p "$S/music/Local Lantern/Paper Harbor" "$S/music/Local Lantern/Glass Orchard" "$S/music/octo" "$S/nd" "$S/octo"
  tone "$S/music/Local Lantern/Paper Harbor/01.flac" 220 'Harbor Morning' 'Local Lantern' 'Paper Harbor' 1
  tone "$S/music/Local Lantern/Paper Harbor/02.flac" 247 'Low Tide' 'Local Lantern' 'Paper Harbor' 2
  tone "$S/music/Local Lantern/Paper Harbor/03.flac" 262 'Signal Fires' 'Local Lantern' 'Paper Harbor' 3
  tone "$S/music/Local Lantern/Glass Orchard/01.flac" 294 'Orchard Gate' 'Local Lantern' 'Glass Orchard' 1
  tone "$S/music/Local Lantern/Glass Orchard/02.flac" 330 'Copper Leaves' 'Local Lantern' 'Glass Orchard' 2
  # What the fake provider serves for every external track (octo-fiesta tags it on download).
  ffmpeg -v error -y -f lavfi -i 'sine=frequency=523:duration=20' -ac 2 -ar 44100 "$S/provider.flac"
}

wait_http() { # wait_http <url> <seconds>
  local i
  for ((i = 0; i < $2 * 4; i++)); do
    curl -fs -o /dev/null "$1" && return 0
    sleep 0.25
  done
  log "timed out waiting for $1"
  return 1
}

subsonic() { # subsonic <base> <user> <password> <endpoint> [query]
  local salt token
  salt="$(head -c 6 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  token="$(printf '%s%s' "$3" "$salt" | md5sum | cut -d' ' -f1)"
  curl -fsS "$1/rest/$4?u=$2&t=$token&s=$salt&v=1.16.1&c=octo-e2e&f=json${5:+&$5}"
}

wait_scan() {
  local i
  for ((i = 0; i < 240; i++)); do
    subsonic "$ND" alice alicepass getScanStatus | grep -q '"scanning":false' && return 0
    sleep 0.25
  done
  log "library scan did not finish"
  return 1
}

start() {
  stop
  install_tools
  rm -rf "$S"
  seed_library
  : >"$S/pids"

  node "$HERE/fake-provider.mjs" "$FAKE_PORT" "$S/provider.flac" >"$S/fake.log" 2>&1 &
  echo $! >>"$S/pids"

  ND_MUSICFOLDER="$S/music" ND_DATAFOLDER="$S/nd" ND_PORT="$ND_PORT" ND_ADDRESS=127.0.0.1 \
    ND_SCANSCHEDULE=0 ND_LOGLEVEL=warn ND_ENABLEINSIGHTSCOLLECTOR=false \
    "$H/navidrome-$NAVIDROME_VERSION/navidrome" >"$S/navidrome.log" 2>&1 &
  echo $! >>"$S/pids"
  wait_http "$ND/ping" 60
  wait_http "http://127.0.0.1:$FAKE_PORT/search/?s=x" 10

  local jwt
  jwt="$(curl -fsS -H 'content-type: application/json' -d '{"username":"alice","password":"alicepass"}' "$ND/auth/createAdmin" \
    | node -e 'process.stdin.on("data",d=>process.stdout.write(JSON.parse(d).token))')"
  curl -fsS -o /dev/null -H 'content-type: application/json' -H "x-nd-authorization: Bearer $jwt" \
    -d '{"userName":"bob","name":"bob","password":"bobpass","isAdmin":false}' "$ND/api/user"
  subsonic "$ND" alice alicepass startScan 'fullScan=true' >/dev/null
  wait_scan

  (
    cd "$S/octo"
    ASPNETCORE_URLS="$OCTO" ASPNETCORE_ENVIRONMENT=Production \
      Subsonic__Url="$ND" Subsonic__AdminUsername=alice Subsonic__AdminPassword=alicepass \
      Subsonic__MusicService=SquidWTF Subsonic__DownloadMode=Track Subsonic__StorageMode=Permanent \
      SquidWTF__Source=Tidal SquidWTF__Quality=LOSSLESS SquidWTF__Instances__0="http://127.0.0.1:$FAKE_PORT" \
      Library__DownloadPath="$S/music/octo" Lyrics__LrclibBaseUrl="http://127.0.0.1:$FAKE_PORT" \
      exec "$H/dotnet/dotnet" "$H/octo-fiesta-${OCTO_FIESTA_COMMIT:0:7}/octo-fiesta.dll"
  ) >"$S/octo-fiesta.log" 2>&1 &
  echo $! >>"$S/pids"
  wait_http "$OCTO/rest/ping?u=alice&p=alicepass&v=1.16.1&c=octo-e2e&f=json" 90

  log "ready: octo-fiesta $OCTO, Navidrome $ND, users alice/alicepass (admin) and bob/bobpass"
}

stop() {
  [[ -f "$S/pids" ]] || return 0
  local pid
  while read -r pid; do kill "$pid" 2>/dev/null || true; done <"$S/pids"
  rm -f "$S/pids"
}

case "${1:-}" in
  start) start ;;
  stop) stop ;;
  test)
    trap stop EXIT
    start
    cd "$REPO"
    npm run --silent prebuild:release-notes >/dev/null # src/generated is git-ignored
    # One file after the other, so the tracks one of them downloads can't change what the other checks.
    for t in octoFiesta orbitOctoFiesta; do
      OCTO_E2E_URL="$OCTO" OCTO_E2E_ND_URL="$ND" OCTO_E2E_STATE="$S" npx vitest run "src/test/$t.e2e.test.ts"
    done
    ;;
  *) echo "usage: $0 start|stop|test" >&2; exit 2 ;;
esac
