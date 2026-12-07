# Psysonic with octo-fiesta

[octo-fiesta](https://github.com/V1ck3s/octo-fiesta) is a Subsonic proxy in front of Navidrome. It
adds a streaming provider's catalogue (Tidal, Deezer, Qobuz, …) to search, artist, album and
playlist results. Those items have ids like `ext-tidal-song-123`. The first time one is streamed,
octo-fiesta downloads it into the Navidrome library. After the rescan it has a normal Navidrome
id, and the `ext-…` id keeps working.

## Connect

- Add the server with **octo-fiesta's address** (port 5274 by default), not Navidrome's, and your
  Navidrome username and password.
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
