export const SAMPLE_RATE = 16_000;
export const MAX_RECORDING_MS = 5 * 60_000;

/** Pause after which dictation stops by itself, long enough to think. */
const SILENCE_MS = 3_000;
/**
 * ponytail: fixed level. In a noisy room it never hears silence and the user
 * stops by hand; measure the background first if that turns out to be common.
 */
const SPEECH_RMS = 0.015;

/** Feed it the live signal; true once the user talked and then went quiet. */
export function createSilenceDetector() {
  let lastSpeechAt: number | null = null;
  return (samples: Float32Array, now: number): boolean => {
    let sum = 0;
    for (const s of samples) sum += s * s;
    if (Math.sqrt(sum / samples.length) >= SPEECH_RMS) {
      lastSpeechAt = now;
      return false;
    }
    return lastSpeechAt !== null && now - lastSpeechAt >= SILENCE_MS;
  };
}

/** Adds the dictated text after what is already written. */
export function appendDictation(current: string, text: string): string {
  if (!current.trim()) return text;
  return /\s$/.test(current) ? current + text : `${current} ${text}`;
}

/** What the browser recorded, as the 16 kHz mono samples the model takes. */
export async function toSamples(recording: Blob): Promise<Float32Array> {
  // Decoding resamples to the rate of the context.
  const context = new OfflineAudioContext(1, 1, SAMPLE_RATE);
  const audio = await context.decodeAudioData(await recording.arrayBuffer());
  const mono = new Float32Array(audio.length);
  for (let c = 0; c < audio.numberOfChannels; c++) {
    const channel = audio.getChannelData(c);
    for (let i = 0; i < mono.length; i++) {
      mono[i] += channel[i] / audio.numberOfChannels;
    }
  }
  return mono;
}
