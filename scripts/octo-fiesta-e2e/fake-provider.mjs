// Stand-in for the streaming provider behind octo-fiesta in the e2e harness: a self-hosted
// Tidal instance (the hifi-api that octo-fiesta's SquidWTF provider talks to) plus an LRCLIB
// lyrics endpoint. Fixed catalogue, no credentials. Everything else is real octo-fiesta code.
// Usage: node fake-provider.mjs <port> <audio.flac>
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';

const port = Number(process.argv[2] ?? 14534);
const audio = readFileSync(process.argv[3]);
const base = `http://127.0.0.1:${port}`;

// Cover ids have Tidal's shape so octo-fiesta advertises coverArt; it fetches the images from
// resources.tidal.com, where these ids don't exist.
const artist = { id: 9001, name: 'Nimbus Arcade', picture: '00000000-0000-0000-0000-000000009001' };
const album = {
  id: 8001, title: 'Cloud Atlas Signals', cover: '00000000-0000-0000-0000-000000008001', numberOfTracks: 4, numberOfVolumes: 1,
  releaseDate: '2024-05-01', duration: 80, explicit: false, type: 'ALBUM', upc: '0000000080011',
  artist, artists: [artist],
};
const track = (id, n, title) => ({
  id, title, version: null, duration: 20, trackNumber: n, volumeNumber: 1, explicit: false,
  isrc: `XXFAKE00${id}`, bpm: 120, copyright: 'test', audioQuality: 'LOSSLESS',
  mediaMetadata: { tags: ['LOSSLESS'] }, artist, artists: [artist], album,
});
// 7004 downloads slowly (SLOW_MS before the first byte), like a large hi-res file.
const tracks = [track(7001, 1, 'Skyline Relay'), track(7002, 2, 'Static Bloom'), track(7003, 3, 'Harbor Lights'), track(7004, 4, 'Slow Tide')];
const SLOW_MS = 20_000;
const playlist = {
  uuid: '11111111-2222-3333-4444-555555555555', title: 'Nimbus Mix', numberOfTracks: tracks.length,
  duration: 80, image: null, squareImage: null, creator: { id: 1, name: 'fake' },
};
const lyrics = '[00:01.00] first line\n[00:05.00] second line\n';

const hit = (q, ...names) => names.some(n => n.toLowerCase().includes(q.toLowerCase()));
const page = items => ({ limit: 25, offset: 0, totalNumberOfItems: items.length, items });

function route(url) {
  const p = url.searchParams;
  const id = Number(p.get('id'));
  switch (url.pathname) {
    case '/search/': {
      if (p.has('s')) return { version: '2.0', data: page(tracks.filter(t => hit(p.get('s'), t.title, artist.name, album.title))) };
      // Albums match on their title only, so a search for the artist name leaves its albumCount
      // at 0, as octo-fiesta's native Tidal provider always reports it.
      if (p.has('al')) return { version: '2.0', data: { albums: page(hit(p.get('al'), album.title) ? [album] : []) } };
      if (p.has('a')) return { version: '2.0', data: { artists: page(hit(p.get('a'), artist.name) ? [artist] : []) } };
      if (p.has('p')) return { version: '2.0', data: { playlists: page(hit(p.get('p'), playlist.title) ? [playlist] : []) } };
      return null;
    }
    case '/info/': {
      const t = tracks.find(x => x.id === id);
      return t && { version: '2.0', data: t };
    }
    case '/album/':
      return id === album.id ? { version: '2.0', data: { ...album, items: tracks.map(item => ({ type: 'track', item })) } } : null;
    case '/artist/':
      if (p.has('f')) return Number(p.get('f')) === artist.id ? { albums: { items: [album] } } : null;
      return id === artist.id ? { version: '2.0', artist: { ...artist, popularity: 1, artistTypes: ['ARTIST'] } } : null;
    case '/playlist/':
      return p.get('id') === playlist.uuid ? { version: '2.0', playlist, items: tracks.map(item => ({ type: 'track', item })) } : null;
    case '/track/': {
      if (!tracks.some(x => x.id === id)) return null;
      const manifest = { mimeType: 'audio/flac', codecs: 'flac', encryptionType: 'NONE', urls: [`${base}/audio/${id}.flac`] };
      return {
        version: '2.0',
        data: {
          trackId: id, assetPresentation: 'FULL', audioQuality: 'LOSSLESS',
          manifestMimeType: 'application/vnd.tidal.bts',
          manifest: Buffer.from(JSON.stringify(manifest)).toString('base64'),
        },
      };
    }
    case '/api/get': {
      const t = tracks.find(x => x.title === p.get('track_name'));
      return t && { id: t.id, trackName: t.title, artistName: artist.name, albumName: album.title, duration: t.duration, instrumental: false, plainLyrics: 'first line\nsecond line', syncedLyrics: lyrics };
    }
    case '/api/search':
      return [];
    default:
      return null;
  }
}

createServer((req, res) => {
  const url = new URL(req.url, base);
  if (url.pathname.startsWith('/audio/')) {
    setTimeout(() => {
      res.writeHead(200, { 'content-type': 'audio/flac', 'content-length': audio.length });
      res.end(audio);
    }, url.pathname === '/audio/7004.flac' ? SLOW_MS : 0);
    return;
  }
  const body = route(url);
  res.writeHead(body ? 200 : 404, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body ?? { detail: 'not found' }));
}).listen(port, '127.0.0.1');
