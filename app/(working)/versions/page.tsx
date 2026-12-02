import type { Metadata } from "next";
import { VersionHistory } from "@/components/navigation/version-history";

export const metadata: Metadata = {
  title: "История версий Канона",
  description: "История изменений базы знаний кампуса «Южный Урал».",
};

export default function VersionsPage() {
  return <VersionHistory />;
}
