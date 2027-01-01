"use client";

import { Check, ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  type Illustration,
  illustrations,
  type Mode,
  type useAppearance,
} from "@/components/use-appearance";
import { Icon, Task } from "./common";

export const modes = {
  system: ["跟随系统", "monitor-choice"],
  light: ["浅色", "sun"],
  dark: ["深色", "moon-choice"],
} as const;

export function Appearance({
  preference,
  close,
}: {
  preference: ReturnType<typeof useAppearance>;
  close: () => void;
}) {
  const [themes, showThemes] = useState(false);
  const { mode, visual, fixed, localOnly, setTheme, setMode } = preference;
  if (themes)
    return (
      <Task
        key="themes"
        title="登录页主题"
        close={close}
        description={
          localOnly
            ? "浏览器不允许保存偏好，选择仅在此页生效。"
            : fixed
              ? "在此浏览器中始终使用选中的插画和配色。"
              : "新标签页随机选择，同一标签页保持一致。选择下方插画即可固定主题。"
        }
      >
        <div className="ac-tabs">
          <button type="button" aria-pressed={!fixed} onClick={() => setTheme(null)}>
            随机
          </button>
          <button type="button" aria-pressed={fixed} onClick={() => setTheme(visual)}>
            固定主题
          </button>
        </div>
        <div className="ac-themes">
          {(Object.keys(illustrations) as Illustration[]).map((id) => (
            <button
              type="button"
              aria-pressed={visual === id}
              key={id}
              onClick={() => setTheme(id)}
            >
              <span aria-hidden style={{ backgroundImage: `url("/visuals/${id}-wide.svg")` }} />
              {illustrations[id]}
              {visual === id && <Check aria-hidden size={16} />}
            </button>
          ))}
        </div>
        <Button variant="link" onClick={() => showThemes(false)}>
          <ChevronLeft aria-hidden />
          返回外观
        </Button>
      </Task>
    );
  return (
    <Task key="modes" title="外观" close={close}>
      <div className="ac-choices">
        {(Object.keys(modes) as Mode[]).map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={mode === value}
            onClick={() => {
              setMode(value);
              close();
            }}
          >
            <Icon name={modes[value][1]} />
            <strong>{modes[value][0]}</strong>
            <Icon name={mode === value ? "selected" : "chevron"} />
          </button>
        ))}
        <button type="button" onClick={() => showThemes(true)}>
          <span className="ac-swatch" />
          <strong>登录页主题</strong>
          {fixed ? illustrations[visual] : "随机"}
          <ChevronRight aria-hidden size={16} />
        </button>
      </div>
      {localOnly && <p role="status">浏览器不允许保存偏好，选择仅在此页生效。</p>}
    </Task>
  );
}
