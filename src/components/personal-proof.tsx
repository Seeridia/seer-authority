"use client";

import { ShieldCheck } from "lucide-react";
import { type ComponentProps, useState } from "react";
import { Task } from "./portal/common";
import type { Profile } from "./portal/sections";
import { type BrowserPrompt, VerificationForm, VerificationIssue } from "./verification";

type Intent = {
  path: string;
  body: object;
  version?: string;
  summary: string;
  accept: string;
  perform: (body: object, prompt: BrowserPrompt) => Promise<void>;
};

export function usePersonalProof(profile?: Profile) {
  const [pending, setPending] = useState<Intent & { trigger: HTMLElement | null }>();
  const [saving, setSaving] = useState(false);
  function confirm(intent: Intent) {
    if (!profile || pending) return;
    if (!profile.password && !profile.mfa) {
      // A recent passwordless sign-in is checked by the original endpoint.
      void intent.perform(intent.body, async (start) =>
        start(await import("@simplewebauthn/browser")),
      );
      return;
    }
    setPending({
      ...intent,
      trigger: document.activeElement instanceof HTMLElement ? document.activeElement : null,
    });
  }
  function cancel() {
    if (saving) return;
    setPending(undefined);
    requestAnimationFrame(() => pending?.trigger?.focus({ preventScroll: true }));
  }
  return {
    profile,
    pending,
    saving,
    setSaving,
    confirm,
    cancel,
    done: () => setPending(undefined),
  };
}

// Keep the draft mounted inside the same dialog. Only the verification fields
// are discarded when the user backs out, including the current password.
export function PersonalTask({
  approval,
  children,
  ...props
}: ComponentProps<typeof Task> & { approval: ReturnType<typeof usePersonalProof> }) {
  const { profile, pending, saving, setSaving, cancel, done } = approval;
  return (
    <Task
      {...props}
      {...(pending && {
        icon: undefined,
        title: (
          <>
            <ShieldCheck aria-hidden="true" />
            确认身份
          </>
        ),
        description: pending.summary,
        close: cancel,
        busy: saving,
      })}
    >
      <div className="verification-original" hidden={!!pending}>
        {children}
      </div>
      {pending && profile && (
        <VerificationForm
          id="proof-code"
          password={profile.password}
          factor={profile.mfa}
          methods={profile.verification}
          accept={pending.accept}
          cancel={cancel}
          onBusy={setSaving}
          options={(password) => ({
            path: "identity/factor/options",
            body: {
              path: `/api/v1/${pending.path}`,
              body: { ...pending.body, ...(profile.password && { password }) },
              ...(pending.version && { ifMatch: `"${pending.version}"` }),
            },
          })}
          onVerify={async (fields, prompt) => {
            if (
              fields.password &&
              "newPassword" in pending.body &&
              pending.body.newPassword === fields.password
            )
              throw new VerificationIssue("请使用与当前密码不同的新密码。");
            await pending.perform({ ...pending.body, ...fields }, prompt);
            done();
          }}
        />
      )}
    </Task>
  );
}
