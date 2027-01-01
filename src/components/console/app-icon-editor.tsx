"use client";
import { ImagePlus } from "lucide-react";
import { useRef, useState } from "react";
import { AppMark, readMark } from "@/components/app-mark";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/workspace";
import { clientIdentity } from "./application-model";
import { Task } from "./common";
import type { Client } from "./model";
import { useAdmin } from "./proof";

export function AppIconEditor({ item, refreshing }: { item: Client; refreshing: boolean }) {
  const { confirm, actionPending } = useAdmin();
  const [open, show] = useState(false);
  const [icon, select] = useState(item.iconPixels ?? null);
  const [error, fail] = useState(false);
  const [loading, busy] = useState(false);
  const job = useRef(0);
  const picker = useRef<HTMLInputElement>(null);
  const unavailable = refreshing || actionPending || item.delivery === "pending";
  function close() {
    job.current++;
    show(false);
    busy(false);
    fail(false);
    select(item.iconPixels ?? null);
  }
  function save() {
    confirm({
      title: "更换应用图标？",
      summary: `${item.name ?? item.application} · ${clientIdentity(item)}`,
      review: icon ? <AppMark pixels={icon} /> : <p>恢复默认图标</p>,
      method: "PATCH",
      path: `clients/${item.id}`,
      body: { iconPixels: icon },
      version: item.version,
      accept: "更新图标",
      success: "应用图标已更新。",
      after: close,
    });
  }
  return (
    <>
      <Button variant="outline" type="button" disabled={unavailable} onClick={() => show(true)}>
        {item.iconPixels ? <AppMark size={20} pixels={item.iconPixels} /> : <ImagePlus />}
        更换应用图标
      </Button>
      {open && (
        <Task title="应用图标" description={item.name || item.id} open close={close}>
          {icon && <AppMark pixels={icon} />}
          <label className="grid gap-2">
            选择 SVG、PNG 或 WebP，文件不超过 512 KB，宽高均不超过 4096 像素。
            <input
              ref={picker}
              type="file"
              aria-invalid={error}
              aria-describedby={error ? "app-icon-error" : undefined}
              disabled={unavailable}
              accept="image/svg+xml,image/png,image/webp"
              onChange={async (e) => {
                const input = e.currentTarget;
                const file = input.files?.[0];
                if (!file) return;
                const id = ++job.current;
                busy(true);
                fail(false);
                try {
                  const data = await readMark(file);
                  if (id === job.current) select(data);
                } catch {
                  if (id === job.current) {
                    fail(true);
                    input.value = "";
                  }
                } finally {
                  if (id === job.current) busy(false);
                }
              }}
            />
          </label>
          {loading && <span role="status">正在读取图标…</span>}
          {error && (
            <div id="app-icon-error">
              <Notice danger message="无法读取图片。请检查格式、大小和尺寸，或换一张图片。" />
            </div>
          )}
          {item.iconPixels && (
            <Button
              variant="ghost"
              disabled={loading || unavailable}
              onClick={() => {
                if (picker.current) picker.current.value = "";
                select(null);
                fail(false);
              }}
            >
              恢复默认图标
            </Button>
          )}
          <div className="sa-buttons">
            <Button
              disabled={unavailable || loading || error || icon === (item.iconPixels ?? null)}
              onClick={save}
            >
              核对图标
            </Button>
            <Button variant="outline" onClick={close}>
              取消
            </Button>
          </div>
        </Task>
      )}
    </>
  );
}
