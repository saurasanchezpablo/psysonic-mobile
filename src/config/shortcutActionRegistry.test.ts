import { expect, it, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({
  player: {
    currentTrack: { id: 'ext-tidal-song-1', title: 'Streaming', serverId: 's1' },
    stop: vi.fn(),
    resetAudioPause: vi.fn(),
    playTrack: vi.fn(),
    initializeFromServerQueue: vi.fn(),
  },
}));

vi.mock('@/features/playback/store/playerStore', () => ({
  usePlayerStore: { getState: () => hoisted.player },
}));
vi.mock('@/lib/api/audio', () => ({ audioStop: vi.fn(async () => {}) }));
vi.mock('@/lib/api/subsonicLibrary', () => ({
  // A proxy answers for a track it has since downloaded under a new library id.
  getSong: vi.fn(async () => ({ id: 'local-1', title: 'Now Local', artist: 'A', album: 'B', albumId: 'al', duration: 1 })),
}));

import { SHORTCUT_ACTION_REGISTRY } from './shortcutActionRegistry';

it('reload keeps the queued id when the server answers under a new one', async () => {
  SHORTCUT_ACTION_REGISTRY.reload.run();
  await vi.waitFor(() => expect(hoisted.player.playTrack).toHaveBeenCalled());
  expect(hoisted.player.playTrack.mock.calls[0][0]).toMatchObject({ id: 'ext-tidal-song-1', title: 'Now Local' });
});
