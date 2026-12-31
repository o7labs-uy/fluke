import { useCallback, useEffect, useRef, useState } from 'react';
import { dictationApi } from '@/shared/lib/api';
import {
  createSilenceDetector,
  MAX_RECORDING_MS,
  toSamples,
} from '../../lib/dictation';

export type DictationPhase = 'idle' | 'starting' | 'recording' | 'transcribing';
export type DictationFailure =
  | 'permission'
  | 'noMicrophone'
  | 'noSpeech'
  | 'failed';

interface UseDictationOptions {
  onText: (text: string) => void;
  onFailure: (failure: DictationFailure) => void;
}

function microphoneFailure(error: unknown): DictationFailure {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'permission';
  }
  return 'noMicrophone';
}

/** Records the microphone and turns it into text on this computer. */
export function useDictation({ onText, onFailure }: UseDictationOptions) {
  const [phase, setPhase] = useState<DictationPhase>('idle');
  const callbacks = useRef({ onText, onFailure });
  useEffect(() => {
    callbacks.current = { onText, onFailure };
  });

  const mounted = useRef(true);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const stop = useCallback(() => {
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop();
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stop();
    };
  }, [stop]);

  const start = useCallback(async () => {
    const fail = (failure: DictationFailure) => {
      if (!mounted.current) return;
      setPhase('idle');
      callbacks.current.onFailure(failure);
    };

    setPhase('starting');
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (error) {
      fail(microphoneFailure(error));
      return;
    }

    const context = new AudioContext();
    let timer: number | undefined;
    const release = () => {
      window.clearInterval(timer);
      stream.getTracks().forEach((track) => track.stop());
      void context.close();
      recorderRef.current = null;
    };
    if (!mounted.current) {
      release();
      return;
    }

    try {
      const recorder = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => chunks.push(e.data);
      recorder.onstop = async () => {
        release();
        if (!mounted.current) return;
        setPhase('transcribing');
        try {
          const samples = await toSamples(
            new Blob(chunks, { type: recorder.mimeType })
          );
          const { text } = await dictationApi.transcribe(samples);
          if (!mounted.current) return;
          if (!text) return fail('noSpeech');
          setPhase('idle');
          callbacks.current.onText(text);
        } catch (error) {
          console.error('Dictation failed', error);
          fail('failed');
        }
      };

      const analyser = context.createAnalyser();
      context.createMediaStreamSource(stream).connect(analyser);
      const frame = new Float32Array(analyser.fftSize);
      const heardSilence = createSilenceDetector();
      const startedAt = performance.now();
      timer = window.setInterval(() => {
        analyser.getFloatTimeDomainData(frame);
        const now = performance.now();
        if (heardSilence(frame, now) || now - startedAt > MAX_RECORDING_MS) {
          stop();
        }
      }, 50);

      recorder.start();
      recorderRef.current = recorder;
      setPhase('recording');
    } catch (error) {
      console.error('Could not record the microphone', error);
      release();
      fail('failed');
    }
  }, [stop]);

  return { phase, start, stop };
}
