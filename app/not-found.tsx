import { StatusPage } from "@/components/status-page";

export default function NotFound() {
  return (
    <main>
      <StatusPage code="404" title="Страница не найдена" description="Проверьте адрес или найдите нужную карточку через справочник кампуса." />
    </main>
  );
}
