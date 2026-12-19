// The sound for waiting conversations (PILOT-F9): off at the start, switched on per device, because a shared office
// computer and a phone of the same member need different choices. The browser may block its storage: then the sound
// stays off.

/** The key of the choice in the storage of the browser. */
const KEY = "prorab.waitingSound";
const ON = "on";

/** The tone: a short, soft high note, long enough to hear and short enough not to disturb. */
const TONE_HZ = 880;
const TONE_SECONDS = 0.25;
const TONE_VOLUME = 0.2;

type KeyStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function browserStorage(): KeyStorage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** True if the sound is switched on on this device. */
export function waitingSoundOn(storage: KeyStorage | null = browserStorage()): boolean {
  try {
    return storage?.getItem(KEY) === ON;
  } catch {
    return false;
  }
}

/** Switches the sound on or off on this device. Returns the choice that is now kept. */
export function setWaitingSound(on: boolean, storage: KeyStorage | null = browserStorage()): boolean {
  try {
    if (on) storage?.setItem(KEY, ON);
    else storage?.removeItem(KEY);
  } catch {
    // A blocked storage keeps nothing.
  }
  return waitingSoundOn(storage);
}

/** Plays the tone, made by the browser, so no sound file is loaded. A browser that refuses to play stays silent. */
export function playWaitingSound(): void {
  try {
    const audio = new AudioContext();
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    tone.frequency.value = TONE_HZ;
    volume.gain.setValueAtTime(TONE_VOLUME, audio.currentTime);
    volume.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + TONE_SECONDS);
    tone.connect(volume).connect(audio.destination);
    tone.start();
    tone.stop(audio.currentTime + TONE_SECONDS);
    tone.onended = () => void audio.close();
  } catch {
    // No sound where the browser has no audio or refuses it.
  }
}
