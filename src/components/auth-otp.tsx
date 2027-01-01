"use client";

import { REGEXP_ONLY_DIGITS } from "input-otp";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "./ui/input-otp";

export function AuthCode({
  id = "code",
  value,
  onChange,
  disabled,
  label,
  errorId,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  label: string;
  errorId?: string;
}) {
  return (
    <div className="auth-code">
      <InputOTP
        maxLength={6}
        id={id}
        name="code"
        autoComplete="one-time-code"
        pushPasswordManagerStrategy="none"
        aria-label={label}
        aria-invalid={errorId ? true : undefined}
        aria-describedby={errorId}
        value={value}
        onChange={onChange}
        disabled={disabled}
        inputMode="numeric"
        pattern={REGEXP_ONLY_DIGITS}
        pasteTransformer={(text) => text.replace(/\s/g, "")}
        required
      >
        <InputOTPGroup>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <InputOTPSlot index={i} key={i} />
          ))}
        </InputOTPGroup>
      </InputOTP>
    </div>
  );
}
