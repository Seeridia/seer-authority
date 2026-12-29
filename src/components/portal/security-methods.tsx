"use client";

import type { PublicKeyCredentialCreationOptionsJSON } from "@simplewebauthn/browser";
import { KeyRound } from "lucide-react";
import { useEffect, useState } from "react";
import { Issue } from "../identity-ui";
import { MethodChoices } from "../method-choices";
import { PersonalTask, usePersonalProof } from "../personal-proof";
import { Button } from "../ui/button";
import { Field, FieldLabel } from "../ui/field";
import { Input } from "../ui/input";
import { methodName, supportsKey, type Verification, VerificationIssue } from "../verification";
import { ApiIssue, api } from "../workspace";
import { Detail, fullTime, Task, TaskActions, Tile } from "./common";
import type { Profile } from "./sections";

type Props = {
  profile: Profile;
  close: () => void;
  open: (panel: "factor" | "securityKey") => void;
};

function reload() {
  location.replace("/account/security");
}

function useOutcome() {
  const [unknown, setUnknown] = useState(false);
  return {
    unknown,
    handle(error: unknown) {
      if (
        !(error instanceof ApiIssue) ||
        (error.status && error.status < 500 && ![409, 412].includes(error.status))
      )
        throw error;
      setUnknown(true);
    },
    notice: unknown && (
      <>
        <Issue message="暂时无法确认更改是否生效。请先刷新安全设置，避免重复提交。" />
        <Button type="button" onClick={reload}>
          刷新安全设置
        </Button>
      </>
    ),
  };
}

function VerificationUnavailable({ close }: { close: () => void }) {
  return (
    <Task
      title="暂时没有可用的验证方式"
      description="请稍后再试。如果已丢失验证器，可以使用恢复码重新绑定。"
      close={close}
    >
      <Button nativeButton={false} render={<a href="/recover" />}>
        使用恢复码
      </Button>
    </Task>
  );
}

export function PersonalPreference({ profile, close, open }: Props) {
  const { preference, platformDefault, methods } = profile.verification;
  const [value, change] = useState(preference);
  const approval = usePersonalProof(profile);
  const outcome = useOutcome();
  if (profile.mfa && !methods.length) return <VerificationUnavailable close={close} />;
  return (
    <PersonalTask
      approval={approval}
      title="首选验证方式"
      description="适用于登录和需要再次确认身份的操作。"
      close={close}
    >
      <form
        method="post"
        className="verification-preference"
        onSubmit={(event) => {
          event.preventDefault();
          if (!profile.mfa || value === preference || outcome.unknown) return;
          approval.confirm({
            path: "identity/factor/preference",
            body: { preference: value },
            accept: "验证并保存",
            summary: `将首选验证方式改为「${methodName[value]}」，下次登录和确认身份时生效。`,
            perform: async (body) => {
              try {
                await api("identity/factor/preference", { method: "POST", body });
                reload();
              } catch (error) {
                outcome.handle(error);
              }
            },
          });
        }}
      >
        <MethodChoices
          value={value}
          change={change}
          personal={{
            platformDefault,
            methods,
            setup: (method) => open(method === "OTP" ? "factor" : "securityKey"),
          }}
        />
        {outcome.notice || (
          <TaskActions
            label="保存"
            busy={false}
            disabled={!profile.mfa || preference === value}
            cancel={close}
          />
        )}
      </form>
    </PersonalTask>
  );
}

type Key = Verification["securityKeys"][number];
type Registration = { id: string; options: PublicKeyCredentialCreationOptionsJSON };

export function SecurityKeys({ profile, close, open }: Props) {
  const keys = profile.verification.securityKeys;
  const [adding, setAdding] = useState(!keys.length);
  const [remove, select] = useState<Key>();
  const [supported, setSupported] = useState(false);
  const [name, setName] = useState("");
  const approval = usePersonalProof(profile);
  const outcome = useOutcome();
  useEffect(() => setSupported(supportsKey() && !!navigator.credentials.create), []);
  if (!profile.mfa)
    return (
      <Task
        title="先设置一次性密码"
        description="安全密钥不可用时，你可以用一次性密码验证身份。"
        close={close}
      >
        <Button onClick={() => open("factor")}>设置一次性密码</Button>
      </Task>
    );
  if (!profile.verification.methods.length) return <VerificationUnavailable close={close} />;
  if (!adding && !remove)
    return (
      <Task
        title="安全密钥"
        description="安全密钥用于双重验证，与登录用的通行密钥分开管理。"
        close={close}
      >
        <ul className="ac-keys">
          {keys.map((key) => (
            <li key={key.id}>
              <Tile>
                <KeyRound aria-hidden="true" />
              </Tile>
              <Detail title={<bdi>{key.name}</bdi>} detail={fullTime(key.createdAt)} />
              <Button variant="outline" size="sm" onClick={() => select(key)}>
                移除
              </Button>
            </li>
          ))}
        </ul>
        {keys.length < 10 ? (
          <Button onClick={() => setAdding(true)}>添加安全密钥</Button>
        ) : (
          <p>最多可绑定 10 把安全密钥。</p>
        )}
      </Task>
    );
  const back = () => {
    if (!keys.length) close();
    else {
      select(undefined);
      setAdding(false);
    }
  };
  const canRemove = keys.length > 1 || profile.verification.methods.includes("OTP");
  const description = remove
    ? `移除后，无法再用「${remove.name}」验证身份。本机保持登录，其他设备需重新登录，应用需重新授权。` +
      (keys.length === 1 && profile.verification.preference === "SecurityKey"
        ? "首选验证方式将改为「跟随平台默认」。"
        : "")
    : "验证身份后，按浏览器提示插入或轻触安全密钥。添加后，本机保持登录，其他设备需重新登录，应用需重新授权。";
  return (
    <PersonalTask
      approval={approval}
      title={remove ? "移除安全密钥？" : "添加安全密钥"}
      description={description}
      close={back}
    >
      {remove && !canRemove ? (
        <Button onClick={() => open("factor")}>请先设置一次性密码</Button>
      ) : !remove && !supported ? (
        <p role="status">当前环境无法添加安全密钥，请换用支持安全密钥的浏览器。</p>
      ) : (
        <form
          method="post"
          onSubmit={(event) => {
            event.preventDefault();
            if (outcome.unknown || (remove ? !canRemove : !name.trim() || keys.length >= 10))
              return;
            const path = remove ? "identity/factor/remove" : "identity/factor/register-options";
            approval.confirm({
              path,
              body: remove ? { id: remove.id } : { name: name.trim() },
              accept: remove ? "验证并移除" : "验证并继续",
              summary: remove
                ? description
                : `验证后，请在浏览器中确认添加「${name.trim()}」。添加后，其他设备需重新登录，应用需重新授权。`,
              perform: async (body, prompt) => {
                try {
                  if (remove) await api(path, { method: "POST", body });
                  else {
                    const { id, options } = await api<Registration>(path, { method: "POST", body });
                    const response = await prompt((browser) =>
                      browser.startRegistration({ optionsJSON: options }),
                    ).catch(() => {
                      void api("identity/factor/register-cancel", {
                        method: "POST",
                        body: { id },
                      }).catch(() => {});
                      throw new VerificationIssue("未能添加安全密钥，请重新验证后再试。");
                    });
                    await api("identity/factor/register", {
                      method: "POST",
                      body: { id, response },
                    });
                  }
                  reload();
                } catch (error) {
                  outcome.handle(error);
                }
              },
            });
          }}
        >
          {!remove && (
            <Field>
              <FieldLabel htmlFor="security-key-name">安全密钥名称</FieldLabel>
              <Input
                id="security-key-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                required
                maxLength={64}
                autoComplete="off"
                placeholder="例如，办公室 USB"
              />
            </Field>
          )}
          {outcome.notice || (
            <TaskActions
              label={remove ? "确认移除" : "添加安全密钥"}
              cancel={back}
              busy={false}
              destructive={!!remove}
              disabled={!remove && !name.trim()}
            />
          )}
        </form>
      )}
    </PersonalTask>
  );
}
