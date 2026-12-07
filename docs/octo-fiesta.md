# Psysonic with octo-fiesta

[octo-fiesta](https://github.com/V1ck3s/octo-fiesta) is a Subsonic proxy in front of Navidrome. It
adds a streaming provider's catalogue (Tidal, Deezer, Qobuz, …) to search, artist, album and
playlist results. Those items have ids like `ext-tidal-song-123`. The first time one is streamed,
octo-fiesta downloads it into the Navidrome library. After the rescan it has a normal Navidrome
id, and the `ext-…` id keeps working.

## Install on Android

This build is called **Fiesta Player** (application id `cloud.theolympus.fiesta`) and is based on
Psysonic. It installs next to the official Psysonic app and keeps its own data, so sign in again.

1. Copy the APK to the phone and open it. Allow installs from that app when Android asks.
2. The APK is signed with a debug key, so Play Protect may warn about it: choose **More details →
   Install anyway**. If it blocks the APK with no way to install, build it with your own key
   (`PSYSONIC_ANDROID_SIGNING`, below).
3. An update installs over the app only when it is signed with the same key. An APK with the
   same id but another key (built on another machine, or a second CI run over the first) needs
   the old app uninstalled first, which removes its sign-in and downloads. The CI APK has its
   own id, so it installs next to this one.

To build the APK yourself, see `MOBILE.md` → Building (Android SDK, NDK 28.2.13676358, JDK 17,
Rust with the `aarch64-linux-android` target):

```sh
npm ci
npx tauri android init --ci
node src-tauri/android/patch-gen.mjs
npx tauri icon src-tauri/icons/ios-app-icon.png   # also rewrites src-tauri/icons: git checkout src-tauri/icons
PSY_MOBILE_SHELL=1 PSYSONIC_ANDROID_SIGNING=/path/to/signing.properties \
  npx tauri android build --ci --apk --target aarch64
```

`signing.properties` names the key: `storeFile`, `storePassword`, `keyAlias` and `keyPassword`
(the debug key is `~/.android/debug.keystore`, `android`, `androiddebugkey`, `android`). The APK
lands in `src-tauri/gen/android/app/build/outputs/apk/universal/release/`. Without a local setup,
run the **Android** workflow on GitHub (Actions → Android → Run workflow, your branch, mode
`apk`). It builds **Fiesta Player CI** (`cloud.theolympus.fiesta.ci`), signed with a key that
changes on every run.

## Connect

- Add the server with **octo-fiesta's address** (port 5274 by default), not Navidrome's, and your
  Navidrome username and password. Use the public `https://` address on the phone: a guest on
  mobile data can't reach a home-network address, and Orbit invites carry the address the host
  used.
- One Navidrome account per person. Each user needs their own account, also for Orbit sessions.
- **Orbit** sessions work with streaming tracks too: guests suggest them, the host approves and
  plays them, and everyone stays in sync, also after octo-fiesta downloads one mid-session. Host
  and guests need this build for that. An unmodified Psysonic in the session still works with
  library tracks; streaming tracks then take about a minute to suggest (octo-fiesta downloads them
  first) and can start out of sync once downloaded.

## Settings

- **Local library index**: can stay on. Search shows octo-fiesta's streaming results next to the
  indexed ones. The index only ever holds the Navidrome library.
- **Settings → Integrations → Play queue sync**: turn it **off** if you queue streaming tracks.
  octo-fiesta does not save `ext-…` tracks in the server play queue. With sync on, Psysonic
  replaces a paused queue with the server's copy after 30 s (on the phone also at start-up), and
  the streaming tracks drop out of it.

## Test on two phones

The test server below fakes the streaming provider, and its Orbit test fakes the audio. Only real
phones can check the audio, and a session between two people with streaming tracks. You need two phones, each signed in with its
own Navidrome account through octo-fiesta, both with Play queue sync off.

1. **Audio.** Search for a song that isn't in the library yet (a streaming result) and play it.
   The first play waits a few seconds while octo-fiesta fetches it. Check seek, next, the lock
   screen controls and the transition to the next song.
2. **Start.** Host: **Orbit** tab → **Create a session**, then share the invite link (copy it
   into a chat).
3. **Join.** Guest: copy the link, then **Orbit** tab → **Join a session** → paste → Join.
4. **Suggest.** Guest: tap a streaming song in search (or hold it → Add to Orbit session). Within
   a few seconds it shows in the host's approval strip. The host accepts it, and both phones play
   it at the same position. Then turn on **Auto-approve suggestions** in the session settings and
   suggest another one: it lands in the host's queue at once.
5. **Mix.** Queue library and streaming songs together, shuffle, pause and resume on the host,
   and use **Catch up** on the guest after skipping away.

## Known limits

These come from octo-fiesta and are reported upstream:

- **Favourites** on a streaming track or album start its download, but the star is never saved.
  The heart shows until the app restarts. Favourite the library copy once it is downloaded.
- **New playlist from a selection** (or from the queue) drops streaming tracks. Adding them to an
  existing playlist works: octo-fiesta downloads each track first, about a minute per track.
  Psysonic waits up to 10 minutes per add, so add more than about ten streaming tracks in parts.
- **Artists** from the native Tidal provider report 0 albums and are hidden from search. Their
  songs and albums still show, and the artist page opens from them.
- Artist links of streaming **playlists** ("curator") lead to "artist not found".

Limits in Psysonic:

- **Download to device** needs tracks that are in the library. Play a streaming album once, then
  download the library copy (search for it again: the streaming album page keeps its old ids).
- Multi-server browse, the car's Artists and Albums tabs, and advanced search with filters only
  show the library.
- With a music-folder selection active, streaming album and artist pages don't open (the folder
  scope stays strict). Select all folders to browse streaming items.
- **Orbit bulk suggestions** go out 32 at a time: a guest's Play All on a long playlist reaches
  the host in batches. With more than 64 suggestions waiting at once, some can land twice.

## Test server (harness)

`scripts/octo-fiesta-e2e/harness.sh` runs a real Navidrome and a real octo-fiesta in user space,
without Docker. A small fake provider (`fake-provider.mjs`) stands in for Tidal, so no account is
needed.

```sh
scripts/octo-fiesta-e2e/harness.sh test    # fresh server, e2e tests (src/test/*.e2e.test.ts), stop
scripts/octo-fiesta-e2e/harness.sh start   # fresh server, left running for manual checks
scripts/octo-fiesta-e2e/harness.sh stop
```

- octo-fiesta: <http://127.0.0.1:15274>. Navidrome: <http://127.0.0.1:14533>.
- Users: `alice` / `alicepass` (admin) and `bob` / `bobpass`.
- Needs `bash`, `curl`, `git`, `node`, `ffmpeg` and `md5sum`. The first run downloads Navidrome
  0.65.0 and the .NET 9 SDK, and builds octo-fiesta at a pinned commit, into
  `~/.cache/psysonic-octo-harness` (`OCTO_E2E_HOME`). Ports: `OCTO_E2E_PORT`, `OCTO_E2E_ND_PORT`
  and `OCTO_E2E_FAKE_PORT`.

**Real:** Navidrome, octo-fiesta and its SquidWTF provider in Tidal mode. That includes `ext-…`
ids, download on first stream, tagging, the rescan and the switch to a library id,
playlist-as-album results, LRCLIB lyrics lookup and the search merge. The Orbit e2e
(`orbitOctoFiesta.e2e.test.ts`) runs two app instances, host `alice` and guest `bob`, in one test
process, each with its own modules and the Orbit hooks mounted.

**Fake:** the Tidal instance and LRCLIB, served by `fake-provider.mjs`. It has one artist, one
four-track album (one track is slow to download) and one playlist. Every track is the same
20-second tone. Ids are `ext-squidwtf-…` rather than `ext-tidal-…`. The fake album search matches
titles only, so artists report 0 albums as with the native Tidal provider. Cover images point at
resources.tidal.com, where the fake ids don't exist, so external covers answer 404. In the Orbit
e2e the audio engine is faked as well: a stream starts at once and its position advances in real
time.
