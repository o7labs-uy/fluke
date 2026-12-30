import { useRef, useState, type ClipboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { create, useModal } from '@ebay/nice-modal-react';
import { ImagePlus, Loader2, X } from 'lucide-react';
import { Button } from '@vibe/ui/components/Button';
import { Alert } from '@vibe/ui/components/Alert';
import { Textarea } from '@vibe/ui/components/Textarea';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@vibe/ui/components/KeyboardDialog';
import { defineModal } from '@/shared/lib/modals';
import { attachmentsApi } from '@/shared/lib/api';
import { useWorkers } from '@/features/sprint/model/useWorkers';
import { useSendAnalystRequest } from '@/features/issues/model/useAnalystRequests';

/**
 * Ask the Analyst for something directly, without Fluke in between: it splits
 * the request into issues inside a milestone, ready to run from the Plan view.
 */

export interface AnalystRequestDialogProps {
  repoId: string;
  repoName: string;
}

export type AnalystRequestResult = 'sent' | 'canceled';

// A closed dialog keeps what was written, per repo, until it is sent.
const drafts = new Map<string, string>();

const AnalystRequestDialogImpl = create<AnalystRequestDialogProps>(
  ({ repoId, repoName }) => {
    const modal = useModal();
    const { t } = useTranslation('common');
    const { data: workers, isLoading } = useWorkers();
    const analyst = workers?.find((w) => w.role === 'analyst' && !w.archived);
    const send = useSendAnalystRequest();
    const fileRef = useRef<HTMLInputElement>(null);
    const [text, setText] = useState(() => drafts.get(repoId) ?? '');
    const [images, setImages] = useState<{ id: string; name: string }[]>([]);
    const [uploading, setUploading] = useState(0);
    const [uploadFailed, setUploadFailed] = useState(false);

    const closeWith = (result: AnalystRequestResult) => {
      modal.resolve(result);
      modal.hide();
      modal.remove();
    };

    const changeText = (value: string) => {
      setText(value);
      drafts.set(repoId, value);
    };

    const addImages = async (files: File[]) => {
      const list = files.filter((f) => f.type.startsWith('image/'));
      if (list.length === 0) return;
      setUploadFailed(false);
      setUploading((n) => n + list.length);
      await Promise.all(
        list.map(async (file) => {
          try {
            const { id } = await attachmentsApi.upload(file);
            setImages((prev) => [...prev, { id, name: file.name }]);
          } catch {
            setUploadFailed(true);
          } finally {
            setUploading((n) => n - 1);
          }
        })
      );
    };

    // Text pasted along with the image still goes into the field.
    const handlePaste = (e: ClipboardEvent) =>
      void addImages(Array.from(e.clipboardData.files));

    const canSend =
      !!analyst && !!text.trim() && uploading === 0 && !send.isPending;

    const submit = () => {
      if (!canSend) return;
      send.mutate(
        {
          analystId: analyst.id,
          repoId,
          text,
          attachmentIds: images.map((i) => i.id),
        },
        {
          onSuccess: () => {
            drafts.delete(repoId);
            closeWith('sent');
          },
        }
      );
    };

    return (
      <Dialog
        open={modal.visible}
        onOpenChange={(open) => !open && closeWith('canceled')}
      >
        <DialogContent className="sm:max-w-[640px]">
          <DialogHeader>
            <DialogTitle>{t('issues.analyst.title')}</DialogTitle>
            <DialogDescription>
              {t('issues.analyst.description', { repo: repoName })}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <Textarea
              autoFocus
              rows={8}
              value={text}
              onChange={(e) => changeText(e.target.value)}
              onPaste={handlePaste}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  submit();
                }
              }}
              aria-label={t('issues.analyst.title')}
              placeholder={t('issues.analyst.placeholder')}
            />
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                multiple
                hidden
                onChange={(e) => {
                  void addImages(Array.from(e.target.files ?? []));
                  e.target.value = '';
                }}
              />
              <Button
                variant="outline"
                size="sm"
                onClick={() => fileRef.current?.click()}
              >
                {uploading > 0 ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ImagePlus className="mr-1.5 h-3.5 w-3.5" />
                )}
                {t('issues.analyst.addImage')}
              </Button>
              {images.map((image) => (
                <span
                  key={image.id}
                  className="inline-flex max-w-[200px] items-center gap-1 rounded-md border border-border px-2 py-1 text-xs text-normal"
                >
                  <span className="truncate">{image.name}</span>
                  <button
                    type="button"
                    aria-label={t('issues.analyst.removeImage', {
                      name: image.name,
                    })}
                    onClick={() =>
                      setImages((prev) => prev.filter((i) => i.id !== image.id))
                    }
                    className="shrink-0 hover:text-high"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
            {uploadFailed && (
              <Alert variant="destructive">
                {t('issues.analyst.uploadFailed')}
              </Alert>
            )}
            {!isLoading && !analyst && (
              <Alert variant="destructive">
                {t('issues.analyst.noAnalyst')}
              </Alert>
            )}
            {send.error && (
              <Alert variant="destructive">{send.error.message}</Alert>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => closeWith('canceled')}>
              {t('buttons.cancel')}
            </Button>
            <Button onClick={submit} disabled={!canSend}>
              {send.isPending && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              )}
              {t('issues.analyst.send')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }
);

export const AnalystRequestDialog = defineModal<
  AnalystRequestDialogProps,
  AnalystRequestResult
>(AnalystRequestDialogImpl);
