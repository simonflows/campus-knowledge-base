"use client";

import { useState, type ComponentProps } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LogIn, LogOut, ShieldCheck } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { SectionNavigation } from "@/components/navigation/section-navigation";
import { roleShortLabels, type SessionUser } from "@/lib/auth";
import { clearEditorialRecovery } from "@/lib/editorial-session-cleanup";

type UserMenuProps = {
  initialUser: SessionUser | null;
};

function AccountLink(props: ComponentProps<typeof Link>) {
  return (
    <SectionNavigation>
      {({ pathname }) => (
        <Link {...props} aria-current={pathname === "/login" ? "page" : undefined} />
      )}
    </SectionNavigation>
  );
}

export function UserMenu({ initialUser }: UserMenuProps) {
  const router = useRouter();
  const [isBusy, setIsBusy] = useState(false);

  const handleLogout = async () => {
    setIsBusy(true);

    try {
      const response = await fetch("/api/auth/session", { method: "DELETE" });
      if (!response.ok) throw new Error("Logout failed");
      clearEditorialRecovery();
      toast.success("Вы вышли из аккаунта");
      router.refresh();
      router.push("/login");
    } catch {
      toast.error("Не удалось завершить сессию");
    } finally {
      setIsBusy(false);
    }
  };

  if (!initialUser) {
    return (
      <div className="flex items-center gap-2">
        <AccountLink
          href="/login"
          className={buttonVariants({
            className: "atlas-account atlas-login",
            size: "sm",
          })}
        >
          <LogIn className="h-4 w-4" aria-hidden="true" />
          <span>Войти</span>
        </AccountLink>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <AccountLink
        href="/login"
        className="atlas-account hidden items-center gap-2 border py-1 pr-1 pl-3 text-left transition-colors sm:flex"
      >
        <span className="flex flex-col">
          <span className="text-xs font-semibold leading-tight">
            {initialUser.name}
          </span>
          <span className="text-[10px] text-muted-foreground">
            {roleShortLabels[initialUser.role]}
          </span>
        </span>
        <Badge variant="secondary" className="gap-1">
          <ShieldCheck className="h-3 w-3" />
          {initialUser.organization}
        </Badge>
      </AccountLink>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        onClick={handleLogout}
        disabled={isBusy}
        aria-label="Выйти из аккаунта"
      >
        <LogOut className="h-4 w-4" />
      </Button>
    </div>
  );
}
