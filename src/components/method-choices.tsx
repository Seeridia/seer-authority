"use client";
import { Info } from "lucide-react";
import { type Method, methodName, type Preference } from "./verification";

type Options = {
  value: Preference;
  change: (value: Preference) => void;
  personal?: {
    platformDefault: Method;
    methods: Method[];
    setup: (value: Method) => void;
  };
};
export function MethodChoices({ value, change, personal }: Options) {
  const choices: Preference[] = personal
    ? ["Default", "OTP", "SecurityKey"]
    : ["OTP", "SecurityKey"];
  return (
    <>
      <fieldset className="verification-choices">
        <legend className="sr-only">{personal ? "首选验证方式" : "默认验证方式"}</legend>
        {choices.map((method) => {
          const content = (
            <span key={method}>
              <strong>{methodName[method]}</strong>
              <small>
                {method === "Default" && personal
                  ? `当前默认使用${methodName[personal.platformDefault]}。`
                  : method === "OTP"
                    ? "输入身份验证器生成的 6 位数字。"
                    : "按浏览器提示，使用已绑定的硬件密钥。"}
              </small>
            </span>
          );
          return personal && method !== "Default" && !personal.methods.includes(method) ? (
            <button type="button" key={method} onClick={() => personal.setup(method)}>
              {content}
              <span className="verification-link">去设置</span>
            </button>
          ) : (
            <label key={method}>
              <input
                type="radio"
                name="method"
                value={method}
                checked={method === value}
                onChange={() => change(method)}
              />
              {content}
            </label>
          );
        })}
      </fieldset>
      <div className="verification-info">
        <Info aria-hidden="true" />
        {personal
          ? "首选方式不可用时，会显示当前允许的其他方式。"
          : "此设置只影响显示顺序，不会停用其他验证方式，也不会覆盖用户的个人选择。"}
      </div>
    </>
  );
}
