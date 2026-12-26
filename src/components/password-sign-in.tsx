"use client";

import Link from "next/link";
import { type FormEvent, useState } from "react";
import { AuthField } from "./auth-fields";
import { Issue, Submit } from "./identity-ui";
import { Button } from "./ui/button";

export function PasswordSignIn({
  disabled,
  busy,
  error,
  submit,
  label,
  back,
  forgot,
  action = "/api/v1/identity/sign-in",
}: {
  disabled: boolean;
  busy: boolean;
  error: string;
  submit: (identifier: string, password: string) => void;
  label: string;
  back?: () => void;
  forgot?: string;
  action?: string;
}) {
  const [attempt, setAttempt] = useState(0);
  function signIn(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (disabled) return;
    const data = new FormData(e.currentTarget);
    submit(String(data.get("email") ?? "").trim(), String(data.get("password") ?? ""));
    setAttempt((value) => value + 1);
  }
  return (
    <form className="auth-form password-panel" method="post" action={action} onSubmit={signIn}>
      <AuthField
        label="邮箱或用户名"
        id="email"
        name="email"
        autoComplete="username"
        placeholder="输入邮箱或用户名"
        maxLength={254}
        disabled={disabled}
        required
        invalid={!!error}
      />
      <AuthField
        label="密码"
        type="password"
        key={attempt}
        id="password"
        name="password"
        autoComplete="current-password"
        maxLength={128}
        required
        disabled={disabled}
        placeholder="输入密码"
        invalid={!!error}
      />
      {forgot && (
        <Link href={forgot} prefetch={false} className="auth-link self-start">
          忘记密码？
        </Link>
      )}
      <Issue message={error} />
      <div className={back ? "grant-actions" : undefined}>
        {back && (
          <Button variant="outline" type="button" disabled={disabled} onClick={back}>
            返回
          </Button>
        )}
        <Submit busy={busy} disabled={disabled} label={label} />
      </div>
    </form>
  );
}
