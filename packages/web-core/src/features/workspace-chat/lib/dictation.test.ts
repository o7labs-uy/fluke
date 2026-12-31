import { describe, expect, it } from 'vitest';
import { appendDictation, createSilenceDetector } from './dictation';

const loud = new Float32Array(64).fill(0.1);
const quiet = new Float32Array(64).fill(0.001);

describe('createSilenceDetector', () => {
  it('waits for speech before it counts silence', () => {
    const heardSilence = createSilenceDetector();
    expect(heardSilence(quiet, 0)).toBe(false);
    expect(heardSilence(quiet, 60_000)).toBe(false);
  });

  it('stops after a long pause, not a short one', () => {
    const heardSilence = createSilenceDetector();
    heardSilence(loud, 0);
    expect(heardSilence(quiet, 2_000)).toBe(false);
    heardSilence(loud, 2_500);
    expect(heardSilence(quiet, 5_000)).toBe(false);
    expect(heardSilence(quiet, 5_500)).toBe(true);
  });
});

it('appendDictation keeps what was already written', () => {
  expect(appendDictation('', 'hola')).toBe('hola');
  expect(appendDictation('Che,', 'hola')).toBe('Che, hola');
  expect(appendDictation('Che,\n', 'hola')).toBe('Che,\nhola');
});
