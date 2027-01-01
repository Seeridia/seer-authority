"use client";

import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";
import { KeyRound } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { AccountLink } from "@/components/account-link";
import { AuthField } from "./auth-fields";
import { AuthCode } from "./auth-otp";
import { Issue } from "./identity-ui";
import { Button } from "./ui/button";
import { Spinner } from "./ui/spinner";
import { ApiIssue, api, explain } from "./workspace";
import "./verification.css";

export type Method = "OTP" | "SecurityKey";
export type Preference = Method | "Default";
export type Methods = {
  methods: Method[];
  preferred: Method | null;
  preference: Preference;
  platformDefault: Method;
};
export type Verification = Methods & {
  securityKeys: { id: string; name: string; createdAt: string }[];
};
export const methodName = { OTP: "一次性密码", SecurityKey: "安全密钥", Default: "跟随平台默认" };
export type ProofFields = {
  password?: string;
  code?: string;
  securityKey?: { id: string; response: AuthenticationResponseJSON };
};
type Options = { id: string; options: PublicKeyCredentialRequestOptionsJSON };
type Request = { path: string; body: object; formContext?: string };

export function supportsKey() {
  return !!(window.isSecureContext && window.PublicKeyCredential && navigator.credentials?.get);
}

export type BrowserPrompt = <T>(
  start: (browser: typeof import("@simplewebauthn/browser")) => Promise<T>,
) => Promise<T>;

async function withBrowserPrompt<T>(
  signal: AbortSignal,
  start: (browser: typeof import("@simplewebauthn/browser")) => Promise<T>,
) {
  const browser = await import("@simplewebauthn/browser");
  signal.throwIfAborted();
  const stop = () => browser.WebAuthnAbortService.cancelCeremony();
  signal.addEventListener("abort", stop, { once: true });
  try {
    const response = await start(browser);
    signal.throwIfAborted();
    return response;
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

function useMethods(initial?: Methods, query?: Request, onSessionLost?: (code: string) => void) {
  const [result, setResult] = useState<Methods>();
  const [error, setError] = useState<ApiIssue>();
  const [retry, setRetry] = useState(0);
  const key = query && JSON.stringify({ ...query, retry });
  useEffect(() => {
    if (!key || initial) return;
    const { path, body, formContext }: Request = JSON.parse(key);
    const controller = new AbortController();
    setError(undefined);
    api<Methods>(path, {
      method: "POST",
      body,
      formContext,
      signal: controller.signal,
    })
      .then((data) => {
        if (!controller.signal.aborted) setResult(data);
      })
      .catch((error: ApiIssue) => {
        if (controller.signal.aborted) return;
        if (onSessionLost && error.rejectsSession) onSessionLost(error.detail.code);
        else setError(error);
      });
    return () => controller.abort();
  }, [key, initial, onSessionLost]);
  return { data: initial ?? result, error, retry: () => setRetry((v) => v + 1) };
}

export class VerificationIssue extends Error {}

type Props = {
  id: string;
  methods?: Methods;
  query?: Request;
  options: (password?: string) => Request;
  password?: boolean;
  factor?: boolean;
  accept: string;
  cancel?: () => void;
  disabled?: boolean;
  beforeSubmit?: ReactNode;
  expiresAt?: number;
  onBusy?: (locked: boolean) => void;
  onSessionLost?: (code: string) => void;
  onVerify: (fields: ProofFields, prompt: BrowserPrompt) => Promise<void>;
};

export function VerificationForm({
  id,
  methods,
  query,
  options,
  password = false,
  factor = true,
  accept,
  cancel,
  disabled,
  beforeSubmit,
  expiresAt,
  onBusy,
  onSessionLost,
  onVerify,
}: Props) {
  const { data, error, retry } = useMethods(methods, query, onSessionLost);
  const [keyAvailable, setKeyAvailable] = useState<boolean>();
  const [selected, select] = useState<Method>();
  const [code, setCode] = useState("");
  const [issue, setIssue] = useState("");
  const [phase, setPhase] = useState<"key" | "submit" | "register">();
  const [expired, setExpired] = useState(false);
  const request = useRef<AbortController | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const allowed =
    data?.methods.filter((m) => m === "OTP" || (m === "SecurityKey" && keyAvailable)) ?? [];
  const ready = keyAvailable !== undefined && (!factor || !!data);
  const method =
    !factor || !ready ? undefined : selected && allowed.includes(selected) ? selected : allowed[0];
  const alternative = allowed.find((m) => m !== method);
  const busy = !!disabled || !!phase;
  const blocked = !ready || (factor && !method) || expired;
  const incomplete = method === "OTP" && code.length !== 6;
  useEffect(() => {
    setKeyAvailable(supportsKey());
    const leave = () => {
      request.current?.abort();
      request.current = null;
    };
    window.addEventListener("pagehide", leave);
    return () => {
      leave();
      window.removeEventListener("pagehide", leave);
    };
  }, []);
  useEffect(() => {
    if (!expiresAt) return;
    const timer = window.setTimeout(
      () => {
        request.current?.abort();
        setCode("");
        setExpired(true);
      },
      Math.max(0, expiresAt - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [expiresAt]);
  useEffect(() => {
    if (!ready) return;
    const frame = requestAnimationFrame(() => {
      const first = form.current?.querySelector<HTMLElement>(
        password && !selected
          ? 'input[name="password"]'
          : method === "OTP"
            ? 'input[name="code"]'
            : 'button[type="submit"]',
      );
      first?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [ready, method, password, selected]);
  function switchTo(next: Method) {
    request.current?.abort();
    setCode("");
    setIssue("");
    select(next);
  }
  function cancelRequest() {
    request.current?.abort();
    if (cancel) cancel();
    else setIssue("安全密钥验证已取消。");
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (request.current || busy || blocked || incomplete) return;
    if (expiresAt && expiresAt <= Date.now()) {
      setExpired(true);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    request.current = controller;
    const fields: ProofFields = {};
    if (password) fields.password = String(new FormData(event.currentTarget).get("password"));
    setIssue("");
    try {
      if (method === "SecurityKey") {
        setPhase("key");
        const { path, body, formContext } = options(fields.password);
        const result = await api<Options>(path, { method: "POST", body, formContext, signal });
        const response = await withBrowserPrompt(signal, (browser) =>
          browser.startAuthentication({ optionsJSON: result.options }),
        );
        fields.securityKey = { id: result.id, response };
      } else if (method === "OTP") fields.code = code;
      signal.throwIfAborted();
      if (expiresAt && expiresAt <= Date.now()) {
        setExpired(true);
        return;
      }
      setPhase("submit");
      onBusy?.(true);
      await onVerify(fields, async (start) => {
        signal.throwIfAborted();
        setCode("");
        setPhase("register");
        onBusy?.(false);
        try {
          return await withBrowserPrompt(signal, start);
        } finally {
          if (!signal.aborted) {
            setPhase("submit");
            onBusy?.(true);
          }
        }
      });
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof VerificationIssue) setIssue(error.message);
      else if (error instanceof ApiIssue) {
        if (onSessionLost && error.rejectsSession) onSessionLost(error.detail.code);
        else if (error.detail.code === "challenge_expired") setExpired(true);
        else if (error.status === 403 && password)
          setIssue("身份验证未通过，请核对验证信息或重新登录。");
        else
          setIssue(
            error.detail.code === "invalid_code" && method === "SecurityKey"
              ? "安全密钥验证未通过，请重试或换一种验证方式。"
              : explain(error),
          );
      } else if (
        error instanceof Error &&
        (error.name === "SecurityError" || error.name === "NotSupportedError")
      ) {
        setKeyAvailable(false);
        select(undefined);
        setIssue("安全密钥暂不可用。若已启用一次性密码，请输入验证器中的 6 位数字。");
      } else setIssue("安全密钥验证已取消或未完成，请重试。");
    } finally {
      if (request.current === controller) {
        request.current = null;
        setPhase(undefined);
        onBusy?.(false);
        setCode("");
        const pw = form.current?.querySelector<HTMLInputElement>('input[name="password"]');
        if (pw) pw.value = "";
      }
    }
  }
  return (
    <form ref={form} className="verification-form" method="post" onSubmit={submit}>
      {expired ? (
        <p role="alert">
          {cancel ? "验证已超时，请返回表单重新确认操作。" : "验证已超时，请返回登录。"}
        </p>
      ) : error ? (
        <>
          <Issue message={explain(error)} />
          <Button type="button" variant="outline" onClick={retry}>
            重新获取验证方式
          </Button>
        </>
      ) : !ready ? (
        <p role="status">正在检查可用的验证方式…</p>
      ) : phase === "register" ? (
        <div className="verification-key" role="status">
          <KeyRound aria-hidden="true" />
          已确认身份。请按浏览器提示完成新密钥的注册。
        </div>
      ) : factor && !method ? (
        <div role="alert">
          <p>
            {data?.methods.includes("SecurityKey")
              ? "当前无法使用安全密钥，请换用支持安全密钥的浏览器。"
              : "当前没有可用的验证方式，请稍后再试。"}
          </p>
          {cancel && (
            <AccountLink className="verification-link" href="/account/security">
              查看登录与安全
            </AccountLink>
          )}
        </div>
      ) : (
        <>
          {password && (
            <AuthField
              id="proof-pw"
              name="password"
              label="当前密码"
              placeholder="请输入当前密码"
              type="password"
              maxLength={128}
              required
              autoComplete="current-password"
              disabled={busy}
            />
          )}
          {method && (
            <div className="verification-choice">
              <div className="verification-heading">
                <strong>{methodName[method]}</strong>
                {alternative && (
                  <button
                    className="verification-link"
                    type="button"
                    disabled={busy}
                    onClick={() => switchTo(alternative)}
                  >
                    改用{methodName[alternative]}
                  </button>
                )}
              </div>
              {method === "OTP" ? (
                <AuthCode
                  id={id}
                  value={code}
                  onChange={setCode}
                  disabled={busy}
                  label="一次性密码"
                />
              ) : (
                <div className="verification-key" role="status">
                  <KeyRound aria-hidden="true" />
                  {phase === "key"
                    ? "请按浏览器提示完成验证，可能需要输入密钥 PIN。"
                    : "开始验证后，请按浏览器提示插入或轻触已绑定的安全密钥。"}
                </div>
              )}
            </div>
          )}
          <Issue message={issue} />
        </>
      )}
      {beforeSubmit}
      <div className="verification-actions">
        {cancel && (
          <Button
            type="button"
            variant="secondary"
            disabled={phase === "submit"}
            onClick={cancelRequest}
          >
            {expired ? "返回表单" : "取消"}
          </Button>
        )}
        {phase === "key" && !cancel && (
          <Button type="button" variant="secondary" onClick={cancelRequest}>
            取消验证
          </Button>
        )}
        {!blocked && (
          <Button type="submit" size="lg" disabled={busy || incomplete}>
            {phase && <Spinner />}
            {phase === "key" || phase === "register" ? "正在等待…" : accept}
          </Button>
        )}
      </div>
    </form>
  );
}
