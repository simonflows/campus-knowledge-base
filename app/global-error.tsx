"use client";

import { StatusPage } from "@/components/status-page";

export default function GlobalError() {
  return (
    <html lang="ru">
      <head><title>Не удалось загрузить Канон</title></head>
      <body style={{ margin: 0 }}>
        <main>
          <StatusPage code="500" title="Не удалось загрузить Канон" description="Обновите страницу, чтобы восстановить работу приложения." retry={() => window.location.reload()} />
        </main>
      </body>
    </html>
  );
}
