"use client";

import { StatusPage } from "@/components/status-page";

export default function PageError({ retry }: { retry: () => void }) {
  return (
    <main>
      <StatusPage code="500" title="Не удалось открыть страницу" description="Попробуйте загрузить страницу ещё раз или вернитесь на главную." retry={retry} />
    </main>
  );
}
