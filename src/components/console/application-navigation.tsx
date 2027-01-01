"use client";

import { ArrowLeft } from "lucide-react";
import type { DirectoryFilter } from "./application-model";
import styles from "./applications.module.css";
import type { Admin } from "./model";
import { useAdmin } from "./proof";

type DirectoryPosition = {
  q: string;
  filter: DirectoryFilter;
  density: string;
  id: string;
  top: number;
};

function owner(admin: Admin) {
  return `${admin.userId}.${admin.expiresAt}`;
}

export function directoryPosition(admin: Admin): DirectoryPosition | undefined {
  if (typeof window === "undefined") return;
  const saved = window.history.state?.appDirectory;
  if (saved?.owner === owner(admin)) return saved;
}

export function rememberDirectory(admin: Admin, position: DirectoryPosition) {
  const scope = owner(admin);
  // Search text and scroll position belong only to this history entry.
  window.history.replaceState(
    {
      ...window.history.state,
      appDirectory: { ...position, owner: scope },
    },
    "",
  );
  // Referrer-Policy is no-referrer. Mark the originating entry independently of its URL.
  const navigation = window.navigation;
  if (navigation?.currentEntry) {
    navigation.updateCurrentEntry({
      state: { ...navigation.currentEntry.getState(), seerDirectory: scope },
    });
  }
}

export function DirectoryBack({ className = styles.back }: { className?: string }) {
  const { admin } = useAdmin();
  return (
    <a
      className={className}
      href="/admin/clients"
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const navigation = window.navigation;
        if (!navigation?.currentEntry) return;
        const previous = navigation
          .entries()
          .slice(0, navigation.currentEntry.index)
          .findLast((entry) => entry.getState()?.seerDirectory === owner(admin));
        if (!previous) return;
        event.preventDefault();
        navigation.traverseTo(previous.key);
      }}
    >
      <ArrowLeft aria-hidden />
      返回应用目录
    </a>
  );
}
