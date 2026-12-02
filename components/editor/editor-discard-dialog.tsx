"use client";

import { useRef } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export function EditorDiscardDialog({
  pending,
  onClose,
}: {
  pending?: { run: () => void };
  onClose: () => void;
}) {
  const stayButton = useRef<HTMLButtonElement>(null);

  return (
    <Dialog
      open={Boolean(pending)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent initialFocus={stayButton}>
        <DialogHeader>
          <DialogTitle>Перейти без сохранения?</DialogTitle>
          <DialogDescription>
            Изменения в открытом материале пропадут. Нажмите «Остаться», чтобы
            продолжить работу.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            ref={stayButton}
            type="button"
            variant="outline"
            onClick={onClose}
          >
            Остаться
          </Button>
          <Button
            type="button"
            onClick={() => {
              onClose();
              pending?.run();
            }}
          >
            Перейти
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
