// iOS decides from the "audio session" whether sound obeys the silent switch
// and whether the microphone may record. Playback and the metronome want
// 'playback' (play even on silent); score following needs 'play-and-record'
// while it listens, and must not be switched back by a metronome starting.

type Kind = 'playback' | 'play-and-record';

let listening = 0;

function set(kind: Kind) {
  const s = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
  if (!s) return;
  try {
    if (s.type !== kind) s.type = kind;
  } catch {
    /* older iOS */
  }
}

/** Sound is about to play: keep playing through the silent switch. */
export function playbackSession() {
  set(listening ? 'play-and-record' : 'playback');
}

/** The microphone is starting. */
export function recordingStarted() {
  listening++;
  set('play-and-record');
}

/** The microphone stopped. */
export function recordingStopped() {
  listening = Math.max(0, listening - 1);
  if (!listening) set('playback');
}
