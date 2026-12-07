/**
 * Two-client Orbit session through octo-fiesta. Skipped unless
 * `scripts/octo-fiesta-e2e/harness.sh test` runs it (it sets OCTO_E2E_URL).
 *
 * Host alice and guest bob each run their own copy of the app modules (a fresh module graph
 * per client) with the Orbit hooks mounted, against the real Navidrome + octo-fiesta. Only the
 * audio engine is fake: a stream starts at once and a playing track advances in real time.
 * The steps build on each other. Only 7002 is streamed (downloaded) here; whether the other
 * tracks are downloaded is up to the other e2e file.
 */
import axios from 'axios';
import { act } from '@testing-library/react';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { invoke } from '@tauri-apps/api/core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const URL = process.env.OCTO_E2E_URL;
const EXT_A = 'ext-squidwtf-song-7003'; // stays a streaming track
const EXT_B = 'ext-squidwtf-song-7002'; // downloaded mid-session, then listed under a new id
// Slow to download (20 s); already downloaded when harness.sh has run the other e2e file first.
const EXT_SLOW = 'ext-squidwtf-song-7004';

async function loadClient(username: string, password: string) {
  vi.resetModules();
  const auth = await import('@/store/authStore');
  auth.useAuthStore.setState({
    servers: [{ id: 'octo', name: 'octo', url: URL!, username, password }],
    activeServerId: 'octo',
  });
  (await import('@/lib/network/activeServerReachability')).setActiveServerReachable(true);
  const orbit = await import('@/features/orbit'); // also registers the Orbit runtime the player consults
  const { useOrbitStore, useOrbitHost, useOrbitGuest, useOrbitSessionControls, useOrbitPendingApprovalCount } = orbit;
  const { usePlayerStore } = await import('@/features/playback/store/playerStore');
  const { getSongForServer } = await import('@/lib/api/subsonicLibrary');
  const { buildStreamUrlForServer } = await import('@/lib/api/subsonicStreamUrl');
  const { songToTrack } = await import('@/lib/media/songToTrack');
  const { handleAudioPlaying } = await import('@/features/playback/store/audioEventHandlers');
  // A root of its own: the test setup's per-test cleanup unmounts what renderHook mounts.
  let view!: { controls: ReturnType<typeof useOrbitSessionControls>; approvals: number };
  const App = () => {
    useOrbitHost();
    useOrbitGuest();
    view = { controls: useOrbitSessionControls(), approvals: useOrbitPendingApprovalCount() };
    return null;
  };
  const root = createRoot(document.createElement('div'));
  await act(async () => root.render(createElement(App)));
  const engine = setInterval(() => {
    const p = usePlayerStore.getState();
    if (p.isPlaybackBuffering && p.currentTrack) handleAudioPlaying(p.currentTrack.duration);
    else if (p.isPlaying && p.currentTrack) usePlayerStore.setState({ currentTime: p.currentTime + 0.1 });
  }, 100);
  return {
    orbit,
    orbitStore: useOrbitStore,
    player: usePlayerStore,
    view: () => view,
    song: (id: string) => getSongForServer('octo', id),
    streamUrl: (id: string) => buildStreamUrlForServer('octo', id),
    // Under the id it was asked for, as the app's queue resolver keeps it.
    track: async (id: string) => ({ ...songToTrack((await getSongForServer('octo', id))!), id }),
    state: () => useOrbitStore.getState().state!,
    stop: () => { clearInterval(engine); act(() => root.unmount()); },
  };
}
type Client = Awaited<ReturnType<typeof loadClient>>;

async function until<T>(read: () => T | Promise<T>, done: (v: T) => boolean, ms = 15_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await read();
    if (done(v)) return v;
    if (Date.now() > end) throw new Error(`timed out; last value: ${JSON.stringify(v)}`);
    await act(() => new Promise(r => setTimeout(r, 250)));
  }
}

/** The guest plays the host's track, within a second of the host's position. */
async function inSync(host: Client, guest: Client, trackId: string) {
  await until(() => {
    const h = host.player.getState();
    const g = guest.player.getState();
    return { host: h.currentTrack?.id, guest: g.currentTrack?.id, playing: g.isPlaying, drift: g.currentTime - h.currentTime };
  }, v => v.host === trackId && v.guest === trackId && v.playing && Math.abs(v.drift) < 1);
}

async function hostPlays(host: Client, id: string) {
  const track = await host.track(id);
  host.player.getState().playTrack(track, [track]);
}

describe.skipIf(!URL)('Orbit through octo-fiesta, two clients', { timeout: 120_000 }, () => {
  let host: Client;
  let guest: Client;
  let local: string[];
  const bobs = () => host.state().queue.filter(q => q.addedBy === 'bob');
  const pending = () => guest.orbitStore.getState().pendingSuggestions;

  beforeAll(async () => {
    axios.defaults.adapter = 'http'; // jsdom's XHR would apply browser CORS rules
    vi.mocked(invoke).mockImplementation(async (cmd: string) => (
      cmd === 'library_resolve_entity_sources' ? [] : cmd === 'audio_get_state' ? { playing: false } : undefined
    ));
    host = await loadClient('alice', 'alicepass');
    guest = await loadClient('bob', 'bobpass');
    const { searchForServer } = await import('@/lib/api/subsonicSearch');
    local = (await searchForServer('octo', 'Local Lantern', { songCount: 20 })).songs
      .filter(s => !s.id.startsWith('ext-')).map(s => s.id);
    const tracks = await Promise.all(local.slice(0, 2).map(host.track));
    host.player.getState().playTrack(tracks[0], tracks);
  });

  afterAll(async () => {
    host?.stop();
    guest?.stop();
    await host?.orbit.endOrbitSession().catch(() => {});
  });

  it('the guest joins and plays the host track at the live position', async () => {
    const state = await host.orbit.startOrbitSession({ name: 'e2e', serverId: 'octo' });
    await guest.orbit.joinOrbitSession(state.sid, 'octo');
    await inSync(host, guest, local[0]);
  });

  it('streaming suggestions reach the host approval strip at once, with no download', async () => {
    const started = Date.now();
    await guest.orbit.suggestOrbitTrack(EXT_A, 'octo');
    await guest.orbit.suggestOrbitTrack(EXT_B, 'octo');
    expect(Date.now() - started).toBeLessThan(2_000);
    await until(() => bobs().map(q => q.trackId), ids => ids.includes(EXT_A) && ids.includes(EXT_B), 6_000);
    expect(host.view().approvals).toBe(2);
    expect(pending()).toEqual([EXT_A, EXT_B]);
    expect(host.player.getState().queueItems.map(ref => ref.trackId)).not.toContain(EXT_A);
    expect((await host.song(EXT_A))?.id).toBe(EXT_A);
    expect((await host.song(EXT_B))?.id).toBe(EXT_B);
  });

  it('a suggestion downloaded while pending is accepted under its id and keeps its attribution', async () => {
    await (await fetch(host.streamUrl(EXT_B))).arrayBuffer(); // octo-fiesta downloads it
    const local_ = await until(() => host.song(EXT_B), song => !!song && song.id !== EXT_B, 60_000);
    expect(local_!.id.startsWith('ext-')).toBe(false);
    expect(pending()).toEqual([EXT_A, EXT_B]);

    for (const q of bobs()) await host.orbit.approveOrbitSuggestion(q);
    expect(host.view().approvals).toBe(0);
    const queue = await until(() => guest.state().playQueue ?? [], q => q.filter(i => i.trackId.startsWith('ext-')).length === 2);
    expect(queue.filter(i => i.trackId.startsWith('ext-'))).toEqual([
      { trackId: EXT_A, addedBy: 'bob' },
      { trackId: EXT_B, addedBy: 'bob' },
    ]);
    await until(pending, ids => ids.length === 0);
  });

  it('the host plays the downloaded track and the guest follows', async () => {
    await hostPlays(host, EXT_B);
    await inSync(host, guest, EXT_B);
    expect(guest.state().currentTrack?.trackId).toBe(EXT_B);
  });

  it('auto-approve: a local and a slow streaming suggestion land in seconds', async () => {
    await host.orbit.updateOrbitSettings({ autoApprove: true });
    await until(() => guest.state().settings?.autoApprove, on => on === true, 6_000);
    const started = Date.now();
    await guest.orbit.suggestOrbitTracks([{ id: local[2], serverId: 'octo' }, { id: EXT_SLOW, serverId: 'octo' }]);
    await until(() => guest.state().playQueue ?? [], q => [local[2], EXT_SLOW].every(id => (
      q.some(i => i.trackId === id && i.addedBy === 'bob')
    )), 8_000);
    expect(Date.now() - started).toBeLessThan(8_000);
    await until(pending, ids => ids.length === 0);
  });

  it('a shuffle keeps the mixed queue and its attribution', async () => {
    const sorted = (q: { trackId: string; addedBy: string }[]) => [...q].sort((a, b) => a.trackId.localeCompare(b.trackId));
    const before = sorted(guest.state().playQueue ?? []);
    const at = guest.state().lastShuffle;
    await host.orbit.triggerOrbitShuffleNow();
    await until(() => guest.state().lastShuffle, last => last > at, 6_000);
    expect(sorted(guest.state().playQueue ?? [])).toEqual(before);
  });

  it('pause and resume on the host reach the guest', async () => {
    host.player.getState().pause();
    await until(() => guest.player.getState().isPlaying, playing => !playing, 6_000);
    host.player.getState().resume();
    await inSync(host, guest, EXT_B);
  });

  it('a guest that paused catches up on Play, and with Catch Up', async () => {
    guest.player.getState().pause();
    await hostPlays(host, EXT_A);
    await until(() => guest.state().currentTrack?.trackId, id => id === EXT_A, 6_000);
    await act(() => new Promise(r => setTimeout(r, 3_000))); // a guest tick: it stays paused
    expect(guest.player.getState().isPlaying).toBe(false);
    guest.player.getState().resume();
    await inSync(host, guest, EXT_A);

    guest.player.getState().pause();
    await hostPlays(host, EXT_B);
    await until(() => guest.state().currentTrack?.trackId, id => id === EXT_B, 6_000);
    await act(() => guest.view().controls.catchUp());
    await inSync(host, guest, EXT_B);
  });

  it('a muted guest cannot suggest, and a banned guest is out', async () => {
    await host.orbit.setOrbitSuggestionBlocked('bob', true);
    await until(() => guest.orbit.evaluateOrbitSuggestGate().reason, reason => reason === 'muted', 6_000);
    await expect(guest.orbit.suggestOrbitTrack(local[3], 'octo')).rejects.toBeInstanceOf(guest.orbit.OrbitSuggestBlockedError);
    await host.orbit.kickOrbitParticipant('bob');
    await until(() => guest.orbitStore.getState().errorMessage, message => message === 'kicked', 6_000);
  });
});
