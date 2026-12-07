/**
 * End-to-end checks against a live octo-fiesta in front of Navidrome. Skipped unless
 * `scripts/octo-fiesta-e2e/harness.sh test` runs them (it sets OCTO_E2E_URL).
 * Order matters: streaming downloads a track and changes its id for the tests after it.
 */
import axios from 'axios';
import { beforeAll, describe, expect, it } from 'vitest';
import { onInvoke } from '@/test/mocks/tauri';
import { useAuthStore } from '@/store/authStore';
import { useLibraryIndexStore } from '@/store/libraryIndexStore';
import { searchForServer } from '@/lib/api/subsonicSearch';
import { getAlbumForServer, getSongForServer } from '@/lib/api/subsonicLibrary';
import { getArtistForServer } from '@/lib/api/subsonicArtists';
import { getLyricsBySongId } from '@/lib/api/subsonicLyrics';
import { addSongsToPlaylist, createPlaylist, getPlaylistForServer } from '@/lib/api/subsonicPlaylists';
import { buildStreamUrlForServer, buildCoverArtUrlForServer } from '@/lib/api/subsonicStreamUrl';
import { apiForServer } from '@/lib/api/subsonicClient';
import { libraryUpsertSongsFromApi } from '@/lib/api/library';
import { mergeLiveSearchResults } from '@/lib/library/liveSearchLocal';
import { resolveAlbumCoverEntry } from '@/cover/resolveEntry';
import { getCachedTrack, resolveBatch } from '@/features/playback/store/queueTrackResolver';
import { setActiveServerReachable } from '@/lib/network/activeServerReachability';

const URL = process.env.OCTO_E2E_URL;
const SERVER = 'octo';
const NAVIDROME = 'nd';
const EXT_SONG = 'ext-squidwtf-song-7001';
const SLOW_SONG = 'ext-squidwtf-song-7004';
const EXT_ALBUM = 'ext-squidwtf-album-8001';
const EXT_ARTIST = 'ext-squidwtf-artist-9001';
const EXT_PLAYLIST = 'pl-squidwtf-11111111-2222-3333-4444-555555555555';
const ALBUM_SONGS = [7001, 7002, 7003, 7004].map(n => `ext-squidwtf-song-${n}`);

const ids = (items: { id: string }[]) => items.map(i => i.id);

async function poll<T>(read: () => Promise<T>, done: (v: T) => boolean, ms = 20_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await read();
    if (done(v) || Date.now() > end) return v;
    await new Promise(r => setTimeout(r, 250));
  }
}

describe.skipIf(!URL)('octo-fiesta e2e', { timeout: 60_000 }, () => {
  beforeAll(() => {
    // jsdom's XHR would apply browser CORS rules; the app talks from a WebView or natively.
    axios.defaults.adapter = 'http';
    useAuthStore.setState({
      servers: [
        { id: SERVER, name: 'octo', url: URL!, username: 'bob', password: 'bobpass' },
        // Navidrome without the proxy: what the local index holds.
        { id: NAVIDROME, name: 'nd', url: process.env.OCTO_E2E_ND_URL!, username: 'bob', password: 'bobpass' },
      ],
      activeServerId: SERVER,
    });
    setActiveServerReachable(true);
  });

  it('search3 returns external songs and playlists next to local hits', async () => {
    const r = await searchForServer(SERVER, 'harbor', { songCount: 20 });
    expect(ids(r.songs)).toContain('ext-squidwtf-song-7003');
    expect(r.songs.some(s => !s.id.startsWith('ext-'))).toBe(true);
    const mix = await searchForServer(SERVER, 'nimbus mix', { albumCount: 20 });
    expect(ids(mix.albums)).toContain(EXT_PLAYLIST);
  });

  it('live search keeps external hits when the local index fills every slot', async () => {
    const local = await searchForServer(NAVIDROME, 'harbor', { songCount: 20 });
    const network = await searchForServer(SERVER, 'harbor', { songCount: 20 });
    const limits = { artists: 5, albums: 5, songs: local.songs.length };
    const merged = mergeLiveSearchResults(local, network, limits);
    expect(ids(merged.songs)).toEqual([...ids(local.songs), 'ext-squidwtf-song-7003']);
  });

  it('opens external album, playlist-as-album and artist pages', async () => {
    const album = await getAlbumForServer(SERVER, EXT_ALBUM, { mirrorToIndex: false });
    expect(ids(album.songs)).toEqual(ALBUM_SONGS);
    const playlist = await getAlbumForServer(SERVER, EXT_PLAYLIST, { mirrorToIndex: false });
    expect(playlist.songs).toHaveLength(ALBUM_SONGS.length);
    const artist = await getArtistForServer(SERVER, EXT_ARTIST);
    expect(ids(artist.albums)).toContain(EXT_ALBUM);
  });

  it('asks octo-fiesta, not Navidrome, for an external album cover', async () => {
    const entry = resolveAlbumCoverEntry(EXT_ALBUM, EXT_ALBUM);
    expect(entry?.fetchCoverArtId).toBe(EXT_ALBUM);
    // The fake provider's images don't exist upstream, so octo-fiesta answers 404 itself;
    // an id it hands to Navidrome comes back as a Subsonic "Artwork not found" instead.
    const res = await fetch(buildCoverArtUrlForServer(URL!, 'bob', 'bobpass', entry!.fetchCoverArtId));
    expect(await res.text()).not.toContain('Artwork not found');
  });

  it('reads synced lyrics of an external song', async () => {
    const lyrics = await getLyricsBySongId(EXT_SONG, { serverId: SERVER });
    expect(lyrics?.synced).toBe(true);
    expect(lyrics?.line.map(l => l.value)).toEqual(['first line', 'second line']);
  });

  it('keeps external songs out of the local index', async () => {
    let seeded: { id: string }[] | undefined;
    onInvoke('library_upsert_songs_from_api', args => {
      seeded = (args as { songs: { id: string }[] }).songs;
      return 0;
    });
    const album = await getAlbumForServer(SERVER, EXT_ALBUM, { mirrorToIndex: false });
    await libraryUpsertSongsFromApi(SERVER, album.songs);
    expect(seeded).toEqual([]);

    // Library sync reads search3 with an empty query, which octo-fiesta passes to Navidrome.
    const data = await apiForServer<{ searchResult3: { song?: { id: string }[] } }>(
      SERVER, 'search3.view', { query: '', songCount: 500, albumCount: 0, artistCount: 0 },
    );
    const songIds = ids(data.searchResult3.song ?? []);
    expect(songIds.length).toBeGreaterThan(0);
    expect(songIds.filter(id => id.startsWith('ext-'))).toEqual([]);
  });

  it('adds a slow-to-download external song to a playlist', async () => {
    const playlist = await createPlaylist('octo e2e', undefined, SERVER);
    // octo-fiesta downloads the track and waits for the rescan before it answers (~20 s here).
    await addSongsToPlaylist(playlist.id, [SLOW_SONG], SERVER);
    const { songs } = await getPlaylistForServer(SERVER, playlist.id);
    expect(songs.map(s => s.title)).toEqual(['Slow Tide']);
  });

  it('streams an external song (with seeking) and it turns local after download + rescan', async () => {
    const url = buildStreamUrlForServer(SERVER, EXT_SONG);
    const full = await fetch(url);
    expect(full.status).toBe(200);
    expect(full.headers.get('content-type')).toContain('audio/');
    expect((await full.arrayBuffer()).byteLength).toBeGreaterThan(100_000);
    const ranged = await fetch(url, { headers: { Range: 'bytes=1000-1999' } });
    expect(ranged.status).toBe(206);

    const song = await poll(() => getSongForServer(SERVER, EXT_SONG), s => !!s && s.id !== EXT_SONG);
    expect(song?.id).not.toBe(EXT_SONG);
    expect(song?.id.startsWith('ext-')).toBe(false);
    const r = await searchForServer(SERVER, 'skyline', { songCount: 20 });
    expect(ids(r.songs)).toEqual([song!.id]);
    // The old id keeps playing from the downloaded copy.
    expect((await fetch(url)).status).toBe(200);
  });

  it('a queued external song keeps its queue id after the id change', async () => {
    useLibraryIndexStore.setState({ masterEnabled: true });
    onInvoke('library_get_status', () => ({ serverId: SERVER, libraryScope: '', syncPhase: 'initial_sync' }));
    const ref = { serverId: SERVER, trackId: EXT_SONG };
    await resolveBatch([ref]);
    expect(getCachedTrack(ref)).toMatchObject({ id: EXT_SONG, title: 'Skyline Relay' });
  });
});
