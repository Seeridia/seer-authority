"use client";
import { Check } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import styles from "./copy.module.css";

export function useCopy(done = "已复制", fallback = "无法访问剪贴板。请选择文本后手动复制。") {
  const source = useRef<HTMLElement>(null);
  const attempt = useRef(0);
  const [status, setStatus] = useState<{ message: string; failed: boolean }>();
  const target = useCallback((node: HTMLElement | null) => {
    source.current = node;
    if (!node) {
      attempt.current++;
      setStatus(undefined);
    }
  }, []);

  useEffect(() => {
    if (!status || status.failed) return;
    const timer = window.setTimeout(() => setStatus(undefined), 4000);
    return () => window.clearTimeout(timer);
  }, [status]);

  function select() {
    if (source.current) window.getSelection()?.selectAllChildren(source.current);
  }

  async function write(value: string, confirmation: string) {
    const node = source.current;
    if (!node || !value) return;
    const id = ++attempt.current;
    const focus = document.activeElement;
    try {
      await navigator.clipboard.writeText(value);
      if (id === attempt.current && node.isConnected) {
        setStatus({ message: confirmation, failed: false });
      }
    } catch {
      if (id !== attempt.current || !node.isConnected) return;
      setStatus({ message: fallback, failed: true });
      // Only select the visible source. A complete local configuration can contain a token.
      if (document.activeElement === focus) select();
    }
  }

  return {
    target,
    copy: () => write(source.current?.textContent ?? "", done),
    write,
    status,
    feedback: status && (
      <div
        className={styles.feedback}
        data-copy-feedback={status.failed ? "error" : "success"}
        role="status"
      >
        {!status.failed && <Check aria-hidden />}
        <span>{status.message}</span>
        {status.failed && (
          <button type="button" onClick={select}>
            选择文本
          </button>
        )}
      </div>
    ),
  };
}
