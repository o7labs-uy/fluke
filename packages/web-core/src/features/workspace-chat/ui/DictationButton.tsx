import { useEffect, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { MicrophoneIcon, SpinnerIcon, StopIcon } from '@phosphor-icons/react';
import type { DictationStatus } from 'shared/types';
import { ConfirmDialog } from '@vibe/ui/components/ConfirmDialog';
import { dictationApi } from '@/shared/lib/api';
import { cn } from '@/shared/lib/utils';
import { useDictation } from '../model/hooks/useDictation';

const STATUS_KEY = ['dictation-status'];

interface DictationButtonProps {
  disabled: boolean;
  onText: (text: string) => void;
  /** null clears the last error. */
  onError: (message: string | null) => void;
}

/** Dictate into the composer. The text is left there to review and send. */
export function DictationButton({
  disabled,
  onText,
  onError,
}: DictationButtonProps) {
  const { t } = useTranslation('common');
  const queryClient = useQueryClient();
  const { data: status } = useQuery({
    queryKey: STATUS_KEY,
    queryFn: dictationApi.status,
    refetchInterval: (query) =>
      query.state.data?.state === 'downloading' ? 1000 : false,
  });
  const download = useMutation({
    mutationFn: dictationApi.download,
    onSuccess: (next: DictationStatus) =>
      queryClient.setQueryData(STATUS_KEY, next),
    onError: () => onError(t('director.dictation.downloadFailed')),
  });
  const { phase, start, stop } = useDictation({
    onText,
    onFailure: (failure) => onError(t(`director.dictation.error.${failure}`)),
  });

  const state = status?.state;
  const previousState = useRef(state);
  useEffect(() => {
    if (previousState.current === 'downloading' && state === 'failed') {
      onError(t('director.dictation.downloadFailed'));
    }
    previousState.current = state;
  }, [state, onError, t]);

  const recording = phase === 'recording';
  const downloading = state === 'downloading';
  const percent = status
    ? Math.floor((status.downloaded_bytes / status.total_bytes) * 100)
    : 0;

  const handleClick = async () => {
    if (recording) return stop();
    onError(null);
    if (state === 'ready') return start();
    const result = await ConfirmDialog.show({
      title: t('director.dictation.download.title'),
      message: t('director.dictation.download.message', {
        size: Math.round((status?.total_bytes ?? 0) / 1_000_000),
      }),
      confirmText: t('director.dictation.download.confirm'),
      variant: 'info',
    });
    if (result === 'confirmed') download.mutate();
  };

  const label = recording
    ? t('director.dictation.stop')
    : phase === 'transcribing'
      ? t('director.dictation.transcribing')
      : downloading
        ? t('director.dictation.downloading', { percent })
        : state === 'unsupported'
          ? t('director.dictation.unsupported')
          : t('director.dictation.start');
  const visibleText = recording
    ? t('director.dictation.listening')
    : phase === 'transcribing' || downloading
      ? label
      : null;
  const busy = phase === 'starting' || phase === 'transcribing' || downloading;
  // While it records it can always be stopped.
  const isDisabled =
    !recording &&
    (disabled ||
      busy ||
      download.isPending ||
      !status ||
      state === 'unsupported');
  const Icon = recording ? StopIcon : busy ? SpinnerIcon : MicrophoneIcon;

  return (
    <button
      type="button"
      onClick={() => void handleClick()}
      disabled={isDisabled}
      aria-label={label}
      title={label}
      className={cn(
        'flex items-center justify-center gap-1 text-sm',
        recording ? 'text-error' : 'text-low hover:text-normal',
        isDisabled && 'cursor-not-allowed hover:text-low',
        isDisabled && !busy && 'opacity-40'
      )}
    >
      <Icon
        className={cn(
          'size-icon-base',
          recording && 'animate-pulse motion-reduce:animate-none',
          busy && 'animate-spin motion-reduce:animate-none'
        )}
        weight={recording ? 'fill' : 'regular'}
      />
      <span aria-live={downloading ? 'off' : 'polite'}>{visibleText}</span>
    </button>
  );
}
