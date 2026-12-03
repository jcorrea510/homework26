// Music: the YouTube / Spotify player, the Music tab and the mini player.
import { S } from './state.js';
import { ambMode } from './ambient.js';
import { $ } from './dom.js';
import { focusOn } from './focus.js';

/* ------------------------------------------------------------------ *
 * Music
 * ------------------------------------------------------------------ */

const ICON_PLAY  = '<svg viewBox="0 0 24 24" fill="currentColor" class="w-4 h-4"><path d="M8 5.5v13l11-6.5z"/></svg>';
const ICON_PAUSE = '<svg viewBox="0 0 24 24" fill="currentColor" class="w-4 h-4"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/></svg>';
const ICON_PREV  = '<svg viewBox="0 0 24 24" fill="currentColor" class="w-4 h-4"><path d="M7 5h2.2v14H7zM19 5.5v13L9.8 12z"/></svg>';
const ICON_NEXT  = '<svg viewBox="0 0 24 24" fill="currentColor" class="w-4 h-4"><path d="M14.8 5h2.2v14h-2.2zM5 5.5v13L14.2 12z"/></svg>';

/** Understands YouTube and Spotify links and pulls out what each API needs. */
export function parseMedia(raw) {
  const value = (raw || '').trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    const host = url.hostname.replace(/^www\./, '');

    if (host === 'youtu.be') return { kind: 'youtube', videoId: url.pathname.slice(1), listId: null };
    if (host.endsWith('youtube.com')) {
      const listId = url.searchParams.get('list');
      const videoId = url.searchParams.get('v') ||
        (url.pathname.startsWith('/embed/') ? url.pathname.slice(7).split('/')[0] : null);
      if (listId || videoId) return { kind: 'youtube', videoId: videoId || null, listId };
    }
    if (host === 'open.spotify.com') {
      const m = url.pathname.match(/\/(track|album|playlist|artist|episode|show)\/([A-Za-z0-9]+)/);
      if (m) return { kind: 'spotify', type: m[1], id: m[2], uri: `spotify:${m[1]}:${m[2]}`,
                      height: m[1] === 'track' ? 152 : 352 };
    }
  } catch (e) { /* not a URL */ }
  return null;
}

const mediaKey = (m) => m ? JSON.stringify(m) : null;

/* --- players ------------------------------------------------------- */

export let mountedKey = null;
let ytPlayer = null, spController = null;
let spState = null, spTitle = '';

let ytApiPromise = null;
function loadYouTubeApi() {
  if (ytApiPromise) return ytApiPromise;
  ytApiPromise = new Promise((resolve, reject) => {
    if (window.YT && window.YT.Player) return resolve(window.YT);
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { if (previous) previous(); resolve(window.YT); };
    const tag = document.createElement('script');
    tag.src = 'https://www.youtube.com/iframe_api';
    tag.onerror = reject;
    document.head.appendChild(tag);
  });
  return ytApiPromise;
}

let spApiPromise = null;
function loadSpotifyApi() {
  if (spApiPromise) return spApiPromise;
  spApiPromise = new Promise((resolve, reject) => {
    window.onSpotifyIframeApiReady = (api) => resolve(api);
    const tag = document.createElement('script');
    tag.src = 'https://open.spotify.com/embed/iframe-api/v1';
    tag.onerror = reject;
    document.head.appendChild(tag);
  });
  return spApiPromise;
}

function teardownMedia() {
  try { if (ytPlayer) ytPlayer.destroy(); } catch (e) { /* already gone */ }
  try { if (spController) spController.destroy(); } catch (e) { /* already gone */ }
  ytPlayer = null; spController = null; spState = null; spTitle = '';
  S.mediaEverPlayed = false;
  $('music-frame').innerHTML = '';
}

async function mountMedia(media) {
  teardownMedia();
  if (!media) { mountedKey = null; updateMiniPlayer(); return; }
  mountedKey = mediaKey(media);
  const frame = $('music-frame');

  if (media.kind === 'youtube') {
    const holder = document.createElement('div');
    frame.appendChild(holder);
    try {
      const YT = await loadYouTubeApi();
      const playerVars = { rel: 0, playsinline: 1 };
      if (media.listId) { playerVars.listType = 'playlist'; playerVars.list = media.listId; }
      ytPlayer = new YT.Player(holder, {
        height: '200', width: '100%',
        videoId: media.videoId || undefined,
        playerVars,
        events: {
          onReady: () => updateMiniPlayer(),
          onStateChange: (e) => {
            if (e.data === 1) { S.mediaEverPlayed = true; S.miniDismissed = false; }
            updateMiniPlayer();
          }
        }
      });
    } catch (e) {
      $('music-error').textContent = "Couldn't reach YouTube.";
    }
    return;
  }

  // Spotify
  const holder = document.createElement('div');
  frame.appendChild(holder);
  try {
    const api = await loadSpotifyApi();
    api.createController(holder, { uri: media.uri, width: '100%', height: media.height }, (controller) => {
      spController = controller;
      controller.addListener('playback_update', (e) => {
        spState = e.data;
        if (!e.data.isPaused) { S.mediaEverPlayed = true; S.miniDismissed = false; }
        updateMiniPlayer();
      });
    });
    // The embed API has no title, but the public oEmbed endpoint does.
    fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(`https://open.spotify.com/${media.type}/${media.id}`)}`)
      .then(r => r.json()).then(d => { spTitle = d.title || ''; updateMiniPlayer(); })
      .catch(() => { /* title stays generic */ });
  } catch (e) {
    $('music-error').textContent = "Couldn't reach Spotify.";
  }
}

export function renderMusicPanel() {
  if (document.activeElement !== $('music-url')) $('music-url').value = S.settings.musicUrl || '';
  $('music-error').textContent = '';
  const media = parseMedia(S.settings.musicUrl);

  // Remounting restarts playback, so only do it when the link itself changed.
  if (mediaKey(media) !== mountedKey) mountMedia(media);

  $('music-popout').classList.toggle('hidden', !media);
  document.querySelectorAll('.amb-btn').forEach(b => b.classList.toggle('on', b.dataset.amb === ambMode));
}

/* --- the bar on the main screen ------------------------------------ */

function fmtSecs(total) {
  if (!isFinite(total) || total < 0) total = 0;
  const m = Math.floor(total / 60), sec = Math.floor(total % 60);
  return `${m}:${String(sec).padStart(2, '0')}`;
}

/** One shape both players report into, so the bar doesn't care which is playing. */
function mediaStatus() {
  if (ytPlayer && typeof ytPlayer.getPlayerState === 'function') {
    let list = null;
    try { list = ytPlayer.getPlaylist(); } catch (e) { /* single video */ }
    let title = '';
    try { title = (ytPlayer.getVideoData() || {}).title || ''; } catch (e) { /* not ready */ }
    const state = ytPlayer.getPlayerState();
    return {
      ok: true,
      playing: state === 1 || state === 3,
      position: ytPlayer.getCurrentTime() || 0,
      duration: ytPlayer.getDuration() || 0,
      title: title || 'YouTube',
      canSkip: !!(list && list.length > 1),
      canSeek: true
    };
  }
  if (spController) {
    return {
      ok: true,
      playing: !!(spState && !spState.isPaused),
      position: spState ? spState.position / 1000 : 0,
      duration: spState ? spState.duration / 1000 : 0,
      title: spTitle || 'Spotify',
      canSkip: false,     // the Spotify embed API exposes no track skipping
      canSeek: true
    };
  }
  return { ok: false };
}

export function updateMiniPlayer() {
  const bar = $('mini-player');
  const status = mediaStatus();
  const inFocus = focusOn && S.settings.focusMusic;
  const show = status.ok && (inFocus || (S.mediaEverPlayed && !S.miniDismissed));

  bar.classList.toggle('hidden', !show);
  $('mini-close').classList.toggle('hidden', inFocus);
  document.body.classList.toggle('has-mini', show && !inFocus);
  if (!show) return;

  $('mini-play').innerHTML = status.playing ? ICON_PAUSE : ICON_PLAY;
  $('mini-play').title = status.playing ? 'Pause' : 'Play';
  $('mini-prev').innerHTML = ICON_PREV;
  $('mini-next').innerHTML = ICON_NEXT;
  $('mini-prev').disabled = !status.canSkip;
  $('mini-next').disabled = !status.canSkip;
  $('mini-prev').title = status.canSkip ? 'Previous' : 'Skipping needs a playlist';
  $('mini-next').title = status.canSkip ? 'Next' : 'Skipping needs a playlist';
  $('mini-title').textContent = status.title;
  $('mini-cur').textContent = fmtSecs(status.position);
  $('mini-dur').textContent = fmtSecs(status.duration);
  $('mini-fill').style.width = status.duration ? `${Math.min(100, (status.position / status.duration) * 100)}%` : '0%';
}

export function mediaCommand(name) {
  const status = mediaStatus();
  if (!status.ok) return;
  if (ytPlayer) {
    if (name === 'toggle') status.playing ? ytPlayer.pauseVideo() : ytPlayer.playVideo();
    if (name === 'next') ytPlayer.nextVideo();
    if (name === 'prev') ytPlayer.previousVideo();
  } else if (spController) {
    if (name === 'toggle') spController.togglePlay();
  }
  setTimeout(updateMiniPlayer, 120);
}

export function mediaSeek(fraction) {
  const status = mediaStatus();
  if (!status.ok || !status.duration) return;
  const target = Math.max(0, Math.min(status.duration, fraction * status.duration));
  if (ytPlayer) ytPlayer.seekTo(target, true);
  else if (spController) spController.seek(target);
  setTimeout(updateMiniPlayer, 120);
}
