"use client";

import Link from "next/link";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { AuthField } from "./auth-fields";
import { Issue, problem, Submit } from "./identity-ui";
import { Button } from "./ui/button";

export function PasswordSignIn({
  heading,
  returning,
  disabled,
  busy,
  identifier,
  status,
  clearError,
  submit,
  label,
  back,
  forgot,
  onForgot,
  action = "/api/v1/identity/sign-in",
}: {
  heading: ReactNode;
  returning?: boolean;
  disabled: boolean;
  busy: boolean;
  identifier: string;
  status?: number;
  clearError: () => void;
  submit: (identifier: string, password: string) => void;
  label: string;
  back: (identifier: string) => void;
  forgot?: string;
  onForgot?: (identifier: string) => void;
  action?: string;
}) {
  const [attempt, setAttempt] = useState(0);
  const [filled, setFilled] = useState(false);
  const account = useRef<HTMLInputElement>(null);
  const secret = useRef<HTMLInputElement>(null);
  const recovery = useRef<HTMLAnchorElement>(null);
  const accountError = status === 400;
  const error =
    status === undefined
      ? ""
      : status === 400
        ? "请输入有效的邮箱或用户名。"
        : status === 401
          ? "登录失败，请核对账户和密码。"
          : problem(status);
  useEffect(() => {
    if (disabled) return;
    if (!attempt && returning && recovery.current) recovery.current.focus();
    else if (!attempt || status === 400) account.current?.focus();
    else if (status !== undefined) secret.current?.focus();
    setFilled(!!account.current?.value.trim() && !!secret.current?.value);
  }, [attempt, disabled, status, returning]);
  const goBack = () => back(account.current?.value ?? "");
  function update() {
    if (error) clearError();
    setFilled(!!account.current?.value.trim() && !!secret.current?.value);
  }
  function signIn(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (disabled || !filled) return;
    const data = new FormData(e.currentTarget);
    submit(String(data.get("email") ?? "").trim(), String(data.get("password") ?? ""));
    setFilled(false);
    setAttempt((value) => value + 1);
  }
  const message = error && (
    <div id="password-error" className="auth-field-error">
      <Issue message={error} />
    </div>
  );
  return (
    <form
      className="auth-form"
      method="post"
      action={action}
      onSubmit={signIn}
      onInput={update}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing || disabled) return;
        event.preventDefault();
        goBack();
      }}
    >
      <div className="auth-form password-panel">
        {heading}
        <AuthField
          ref={account}
          defaultValue={identifier}
          label="邮箱或用户名"
          id="email"
          name="email"
          autoComplete="username"
          placeholder="输入邮箱或用户名"
          maxLength={254}
          disabled={disabled}
          required
          invalid={accountError}
          aria-describedby={accountError ? "password-error" : undefined}
        />
        {accountError && message}
        <AuthField
          ref={secret}
          label="密码"
          type="password"
          key={attempt}
          id="password"
          name="password"
          autoComplete="current-password"
          maxLength={128}
          required
          disabled={disabled}
          placeholder="请输入密码"
          invalid={status === 401}
          aria-describedby={error && !accountError ? "password-error" : undefined}
        />
        {!accountError && message}
        <div className="password-actions">
          {forgot && (
            <Link
              ref={recovery}
              href={forgot}
              prefetch={false}
              className="auth-link forgot-link"
              aria-disabled={disabled}
              onNavigate={(event) => {
                if (disabled) return event.preventDefault();
                onForgot?.(account.current?.value ?? "");
                setFilled(false);
                setAttempt((value) => value + 1);
              }}
            >
              忘记密码？
            </Link>
          )}
          <Button
            variant="secondary"
            type="button"
            disabled={disabled}
            onClick={goBack}
            className="auth-desktop"
          >
            返回
          </Button>
          <Submit busy={busy} disabled={disabled || !filled} label={label} />
          <button
            type="button"
            className="auth-link auth-mobile"
            disabled={disabled}
            onClick={goBack}
          >
            其他方式
          </button>
        </div>
      </div>
      <button type="button" className="auth-back auth-mobile" disabled={disabled} onClick={goBack}>
        返回
      </button>
    </form>
  );
}
