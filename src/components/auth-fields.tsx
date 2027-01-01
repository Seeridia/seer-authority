"use client";

import {
  AppWindow,
  BookOpen,
  Eye,
  EyeOff,
  LockKeyhole,
  type LucideIcon,
  Mail,
  UserRound,
} from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { useState } from "react";
import type { DisplayStep } from "@/server/provider/presentation";
import { AppMark } from "./app-mark";
import { Field, FieldDescription, FieldLabel } from "./ui/field";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "./ui/input-group";

type Props = ComponentProps<"input"> & {
  id: string;
  label: string;
  icon?: LucideIcon;
  action?: ReactNode;
  hint?: ReactNode;
  invalid?: boolean;
};
export function AuthField({ id, label, icon: Icon, type, action, hint, invalid, ...input }: Props) {
  const [visible, setVisible] = useState(false);
  const secret = type === "password";
  const Leading = Icon ?? (secret ? LockKeyhole : type === "email" ? Mail : UserRound);
  return (
    <Field
      data-disabled={input.disabled || undefined}
      data-invalid={invalid || undefined}
      className="auth-field"
    >
      <div className="auth-label">
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        {action}
      </div>
      <InputGroup>
        <InputGroupInput
          id={id}
          type={secret && visible ? "text" : type}
          aria-invalid={invalid}
          autoCapitalize="none"
          spellCheck={false}
          aria-describedby={hint ? `${id}-hint` : undefined}
          {...input}
        />
        <InputGroupAddon>
          <Leading aria-hidden="true" strokeWidth={1.7} />
        </InputGroupAddon>
        {secret && (
          <InputGroupAddon align="inline-end">
            <InputGroupButton
              size="icon-sm"
              aria-pressed={visible}
              aria-label={visible ? "隐藏密码" : "显示密码"}
              disabled={input.disabled}
              onClick={() => setVisible(!visible)}
            >
              {visible ? (
                <EyeOff aria-hidden="true" strokeWidth={1.7} />
              ) : (
                <Eye aria-hidden="true" strokeWidth={1.7} />
              )}
            </InputGroupButton>
          </InputGroupAddon>
        )}
      </InputGroup>
      {hint && <FieldDescription id={`${id}-hint`}>{hint}</FieldDescription>}
    </Field>
  );
}

export function UsernameField(props: Partial<Props>) {
  return (
    <AuthField
      label="用户名"
      id="username"
      name="username"
      autoComplete="username"
      placeholder="选择一个用户名"
      required
      minLength={3}
      maxLength={30}
      pattern="[a-zA-Z0-9._]{3,30}"
      hint="3–30 个字符，可使用英文字母、数字、点和下划线。"
      {...props}
    />
  );
}

export type AuthApp = Pick<DisplayStep, "name" | "host" | "iconPixels">;

export function AppTile({ app }: { app: AuthApp }) {
  const Icon = app.name === "Blog" ? BookOpen : AppWindow;
  return (
    <span className="app-tile" aria-hidden="true">
      {app.iconPixels ? <AppMark pixels={app.iconPixels} size={28} /> : <Icon strokeWidth={1.65} />}
    </span>
  );
}

export function RequestContext({ app }: { app: AuthApp }) {
  return (
    <span className="request-context">
      <AppTile app={app} />
      <span>
        <bdi>{app.name}</bdi>
        <bdi>{app.host}</bdi>
      </span>
    </span>
  );
}

export function LoginHeading({
  app,
  title,
  recent,
}: {
  app?: AuthApp;
  title: string;
  recent?: string;
}) {
  return (
    <header className="auth-heading login-heading">
      {app && <AppTile app={app} />}
      <div>
        <h1>
          {title}
          {app && (
            <>
              {" "}
              <bdi>{app.name}</bdi>
            </>
          )}
        </h1>
        {app && <bdi className="request-host">{app.host}</bdi>}
        {recent && (
          <p className="last-method">
            上次使用 <bdi>{recent}</bdi> 登录。
          </p>
        )}
      </div>
    </header>
  );
}

export function AuthHeading({
  title,
  children,
  app,
  icon: Icon,
}: {
  title: ReactNode;
  app?: AuthApp;
  icon?: LucideIcon;
  children?: ReactNode;
}) {
  return (
    <header className="auth-heading">
      {app ? (
        <RequestContext app={app} />
      ) : (
        Icon && (
          <span className="step-icon">
            <Icon aria-hidden="true" strokeWidth={1.7} />
          </span>
        )
      )}
      <h1>{title}</h1>
      {children && <p>{children}</p>}
    </header>
  );
}
