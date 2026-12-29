import { useTranslation } from 'react-i18next';
import { create, useModal } from '@ebay/nice-modal-react';
import { Button } from '@vibe/ui/components/Button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@vibe/ui/components/KeyboardDialog';
import { defineModal } from '@/shared/lib/modals';

export type UnreviewedMergeChoice = 'merge' | 'review' | null;

/**
 * Merging an approved PR with changes the user asked for later, which nobody
 * reviewed. Mockup: design/mockups/fluke-v2/pedir-cambios.html.
 */
const UnreviewedMergeImpl = create<{ commits: number; round: number }>(
  ({ commits, round }) => {
    const { t } = useTranslation('common');
    const modal = useModal();
    const close = (choice: UnreviewedMergeChoice) => {
      modal.resolve(choice);
      modal.hide();
    };
    return (
      <Dialog open={modal.visible} onOpenChange={() => close(null)}>
        <DialogContent role="alertdialog" className="sm:max-w-[460px]">
          <DialogHeader>
            <DialogTitle>{t('issues.plan.asked.dialog.title')}</DialogTitle>
            <DialogDescription className="text-left">
              {t('issues.plan.asked.dialog.body', { count: commits, round })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              className="sm:mr-auto"
              onClick={() => close('merge')}
            >
              {t('issues.plan.asked.dialog.merge')}
            </Button>
            <Button variant="outline" autoFocus onClick={() => close(null)}>
              {t('mergePr.confirm.cancel')}
            </Button>
            <Button onClick={() => close('review')}>
              {t('issues.plan.asked.dialog.review')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }
);

export const UnreviewedMergeDialog = defineModal<
  { commits: number; round: number },
  UnreviewedMergeChoice
>(UnreviewedMergeImpl);
