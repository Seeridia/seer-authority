import { randomBytes } from "node:crypto";

function esc(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

import { factorScript } from "./frame-factor";
import { factorStyles } from "./frame-factor-styles";
import { styles } from "./frame-styles";
import type { DisplayStep } from "./presentation";

export type FrameApp = {
  callback: string;
  name: string;
  managed: boolean;
  privateNetwork: boolean;
  mail: boolean;
};
export type FrameView = {
  step?: DisplayStep;
  panel?:
    | "email"
    | "signup"
    | "sent"
    | "password"
    | "factor"
    | "denied"
    | "expired"
    | "network"
    | "unavailable"
    | "blocked";
  ticket?: string;
  address?: string;
  resendAt?: number;
  identifier?: string;
  error?: string;
  retry?: boolean;
};

const icon = (name: string) => `<img alt="" src="/api/v1/frame/assets/${name}">`;
const link = (to: string, label: string, style = "link") =>
  `<button type="button" data-show="${to}" class="${style}">${label}</button>`;
const hidden = (name: string, value: string) =>
  `<input type="hidden" name="${name}" value="${esc(value)}">`;
const submit = (label: string, style = "") =>
  `<button class="${style}" type="submit">${label}</button>`;
const cancel = (label = "取消") =>
  `<button class="link center" type="submit" form="cancel">${label}</button>`;
const lead = (title: string, text = "") =>
  `<div class="lead"><h1>${title}</h1>${text ? `<p>${text}</p>` : ""}</div>`;
const mail = (label = "邮箱") =>
  `<label class="email">${label}${icon("mail")}<input type="email" name="email" maxlength="254" placeholder="输入邮箱地址" autocomplete="email" required></label>`;
const invalid = ' aria-invalid="true" aria-describedby="frame-error"';
const code = (label: string, deferred = false, error = "") =>
  `<div class="otp"${deferred ? " hidden" : ""}>${'<span aria-hidden="true"></span>'.repeat(6)}<input name="code"${deferred ? " disabled" : ""} aria-label="${label}" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required${error ? invalid : ""}></div>${error}`;
const grants = new Map<string, [string, string, string]>([
  ["openid", ["key", "账户标识", "用于识别你的账户。"]],
  ["profile", ["user", "名称和头像", "可选。开启后也会共享用户名，关闭后仍可继续。"]],
  ["email", ["mail", "邮箱地址", "只共享已验证的邮箱地址及其验证状态。"]],
  ["groups", ["key", "应用权限组", "只共享此应用要求的权限组标识，不包含成员名单。"]],
]);

function permissions(scopes: string[]) {
  return scopes
    .map((scope) => {
      const grant = grants.get(scope);
      if (!grant) throw new TypeError("Unknown scope");
      const [image, title, note] = grant;
      return `<div class="permission"><span class="tile">${icon(image)}</span><div class="stack"><strong>${title}</strong><small id="grant-${scope}">${note}</small></div>${scope === "profile" ? '<input class="profile-switch" aria-label="名称和头像" aria-describedby="grant-profile" type="checkbox" role="switch" name="shareProfile">' : "<small>必需</small>"}</div>`;
    })
    .join("");
}

function help(app: FrameApp, blocked = false) {
  return `${lead("只用过第三方登录？", "如果应用提供原来的登录方式，关闭登录框后可直接选择。")}
  <div class="step"><code>01</code><div class="lead"><strong>登录原账户</strong><p>在当前浏览器中打开 SEER 账户中心，用原来绑定的平台登录。</p></div></div>
  <div class="step"><code>02</code><div class="lead"><strong>添加登录方式</strong><p>在「登录与安全」中设置密码${app.mail ? "或验证邮箱" : ""}，再回到应用登录。</p></div></div>
  <div class="note">${icon("info")}${app.managed ? "此应用仅限已有账户登录。" : "请为原账户添加登录方式，避免重复注册。"}</div>
  ${blocked ? link("blocked", "返回", "outline") : app.mail ? link("bound", "用已验证的邮箱登录", "") : link("password", "使用密码登录", "outline")}
  ${blocked ? "" : cancel("保留草稿并关闭")}`;
}

function panels(app: FrameApp, view: FrameView) {
  const { step, panel, ticket, address } = view;
  const name = esc(app.name);
  const error = view.error ? `<p id="frame-error" role="alert">${esc(view.error)}</p>` : "";
  const screens = new Map<string, string>();
  const add = (id: string, body: string) => screens.set(id, body);
  const reload = (label: string, style = "") =>
    `<button type="button" class="${style}" data-reload>${label}</button>`;
  if (!step) {
    if (panel === "network")
      add("network", lead("请使用私网登录入口", "请连接私网后，从应用的私网入口重新登录。"));
    else if (panel === "blocked") {
      add(
        "blocked",
        lead(
          "此浏览器暂时无法在这里登录",
          "登录框无法读取登录状态。请换用支持分区 Cookie 的浏览器重试。",
        ) + link("help", "查看登录帮助", "outline"),
      );
      add("help", help(app, true));
    } else if (panel === "unavailable")
      add(
        "unavailable",
        lead("暂时无法完成登录", "请稍后重试，或关闭登录框后重新登录。") +
          (view.retry ? reload("重试") : ""),
      );
    else
      add(
        "expired",
        `<span class="tile">${icon("info")}</span>` +
          lead("登录请求已失效", "请关闭登录框，回到原应用重新登录。"),
      );
  } else {
    const form = (action: string, body: string, id = "") =>
      `<form ${id ? `id="${id}"` : ""} method="post" action="/api/v1/frame" autocapitalize="none" spellcheck="false">${hidden("flow", step.id)}${hidden("action", action)}${body}</form>`;
    const { identity } = step;
    const person =
      identity &&
      `<span class="avatar" aria-hidden="true">${esc(Array.from(identity.name)[0] ?? "")}</span>
      <span class="stack"><strong><bdi>${esc(identity.name)}</bdi></strong><small><bdi>${esc(identity.username ? `@${identity.username}` : (identity.email ?? "SEER 账户"))}</bdi></small></span>`;
    const primary = step.stage === "login";
    const challenge = step.stage === "totp" || panel === "factor";
    const choose = !!person && step.choose;
    const inside = challenge ? "factor" : primary ? "login" : "consent";
    const entry = choose ? "choose" : inside;
    if (panel === "denied")
      add(
        "denied",
        lead("当前账户无法访问此应用", "请切换账户，或联系应用管理员。") +
          link("login", "切换账户", "") +
          cancel(),
      );
    if (app.privateNetwork && (primary || choose) && !panel) {
      add(
        "private",
        lead(`登录 ${name}`, app.managed ? "本次登录需要双重验证。" : "") +
          '<span class="tag ok">已连接私网</span>' +
          link(entry, "使用 SEER 登录", "") +
          reload("检查网络", "outline"),
      );
    }
    if (person && choose) {
      add(
        "choose",
        lead(
          app.managed ? "选择账户" : `继续登录 ${name}`,
          app.managed ? "选择本次登录使用的账户，不影响其他站点。" : "",
        ) +
          link(inside, `${person}继续${icon("next")}`, "person") +
          link("switch", `${icon("plus")}使用其他账户`, "outline") +
          cancel(),
      );
    }
    if (challenge) {
      const label = identity ? `<span class="tag"><bdi>${esc(identity.name)}</bdi></span>` : "";
      add(
        "factor",
        `<div class="links"><h1>双重验证</h1>${label}</div>` +
          form(
            ticket ? "complete" : "totp",
            (ticket ? hidden("ticket", ticket) : "") +
              `<div class="factor-method" hidden><strong></strong><button type="button" class="link" hidden>切换验证方式</button></div>
            <div class="factor-key" hidden>${icon("key")}开始验证后，请按浏览器提示插入或轻触已绑定的安全密钥。</div>
            ${code("一次性密码", true)}
            <p role="status">正在检查可用的验证方式…</p>
            <button data-retry type="button" class="link center" hidden>重新获取验证方式</button>
            <button type="submit" hidden>验证</button>
            <button data-stop type="button" class="link center" hidden>取消验证</button>`,
            "factor-form",
          ) +
          '<div class="links"><details><summary>使用恢复码</summary><p>请在 SEER 登录页打开「帮助」，用当前密码和恢复码重新绑定验证器，再回到应用登录。</p></details>' +
          link("switch", "切换账户") +
          "</div>",
      );
    } else if (primary) {
      if (panel === "email" && ticket && address) {
        const [local, domain] = address.split("@");
        const wait = Math.max(0, (view.resendAt ?? 0) - Date.now());
        add(
          "email",
          lead(
            "查看邮箱",
            `请输入发至 <bdi>${esc(local?.[0] ?? "")}•••@${esc(domain ?? "")}</bdi> 的 6 位验证码，有效期为 5 分钟。`,
          ) +
            form(
              "verify",
              hidden("ticket", ticket) +
                code("邮箱验证码", false, error) +
                `<div class="row"><button type="submit" class="outline" form="back">更换邮箱</button>${submit("验证并继续")}</div>`,
            ) +
            form(
              "resend",
              hidden("ticket", ticket) +
                `<button class="link center" type="submit" data-resend="${wait}"${wait ? " disabled" : ""}>重新发送验证码</button>`,
            ) +
            form("back", hidden("ticket", ticket), "back"),
        );
      }
      if (panel === "signup" && ticket && app.mail && !app.managed)
        add(
          "signup",
          lead("设置用户名", "邮箱已验证。创建账户后，SEER 会按应用的访问规则检查你能否登录。") +
            form(
              "create",
              hidden("ticket", ticket) +
                `<label>用户名<input name="username" autocomplete="username" minlength="3" maxlength="30" pattern="[a-zA-Z0-9._]{3,30}" required${error ? invalid : ""}></label>${error}<p>使用 3 至 30 个英文字母、数字、点或下划线。</p><p>创建账户即表示你同意使用条款并已阅读隐私说明。</p><div class="row">` +
                '<button class="outline" type="submit" form="cancel">取消</button>' +
                submit("创建账户") +
                "</div>",
            ),
        );
      if (panel === "sent")
        add(
          "sent",
          lead(
            "查看邮箱",
            "如果这个邮箱已绑定账户并通过验证，且账户设有密码，我们会发送重置链接。请在 15 分钟内通过最新邮件中的链接重置密码。",
          ) + link("password", "返回密码登录", "outline"),
        );
      add(
        "login",
        (app.managed || !app.mail
          ? lead(`登录 ${name}`)
          : lead("登录或注册", "首次注册需先验证邮箱，再设置用户名。")) +
          form(
            "passkey",
            '<button type="button" class="outline" hidden data-get-key>使用通行密钥</button><p role="status" hidden></p>',
            "passkey-form",
          ) +
          (app.mail
            ? form("email", mail(app.managed ? "已验证的邮箱" : "邮箱") + submit("使用邮箱继续"))
            : "") +
          `<div class="${app.mail ? "links" : "stack"}">` +
          link("password", "使用密码", app.mail ? "link" : "") +
          link("help", `只用过第三方登录？${icon("help")}`) +
          "</div>",
      );
      const passwordError = panel === "password" ? error : "";
      add(
        "password",
        form(
          "login",
          `<label>邮箱或用户名<input name="email" type="text" maxlength="254" autocomplete="username" placeholder="输入邮箱或用户名" value="${passwordError ? esc(view.identifier ?? "") : ""}" required></label>
          <div class="secret"><label for="secret">密码</label>
          <input id="secret" name="password" type="password" maxlength="128" autocomplete="current-password" required${passwordError ? invalid : ""}>
          <button class="reveal" type="button" aria-controls="secret" aria-label="显示密码">
            <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M2 12Q12 -4 22 12Q12 28 2 12Z"/><circle cx="12" cy="12" r="3"/><path class="slash" d="M3 3l18 18"/>
            </svg>
          </button></div>${passwordError}${submit("登录")}`,
        ) +
          '<div class="links">' +
          (app.mail ? link("forgot", "忘记密码？") : "") +
          link("login", "其他登录方式") +
          "</div>",
      );
      add("help", help(app));
      if (app.mail) {
        add(
          "bound",
          lead("使用已验证的邮箱登录", "仅限已有账户。请输入你在 SEER 账户中心验证过的邮箱。") +
            form("bound", mail() + submit("发送验证码")) +
            link("help", "返回登录帮助"),
        );
        add(
          "forgot",
          lead("重置密码", "请输入账户已验证的邮箱。") +
            form(
              "forgot",
              mail() +
                `<div class="row">${link("password", "返回", "outline")}${submit("发送重置链接")}</div>`,
            ),
        );
      }
    } else if (person) {
      add(
        "consent",
        lead(step.scopes.length ? `允许 ${name} 读取这些资料？` : `继续登录 ${name}？`) +
          link("switch", `${person}<span class="switch-label">切换账户</span>`, "person") +
          form(
            "consent",
            (step.shared.length
              ? "<p>已允许共享" +
                step.shared.map((scope) => grants.get(scope)?.[1]).join("、") +
                "。</p>"
              : "") +
              (step.scopes.length ? `<div>${permissions(step.scopes)}</div>` : "") +
              hidden("accept", "true") +
              `<div class="row"><button type="submit" form="cancel" class="outline">${step.scopes.length ? "拒绝本次授权" : "取消登录"}</button>${submit(step.scopes.length ? "允许并继续" : "继续登录")}</div>`,
          ),
      );
    }
    if (challenge || person)
      add(
        "switch",
        lead(
          "切换账户？",
          "切换后需要重新验证身份。原账户的个人资料和私人草稿将隐藏，其他站点保持登录。",
        ) +
          form(
            "switch",
            `<div class="row"><button type="button" class="outline" data-switch-back>取消</button>${submit("继续切换")}</div>`,
          ),
      );
  }
  const initial = panel && screens.has(panel) ? panel : screens.keys().next().value;
  const inlineError = initial === "password" || initial === "email" || initial === "signup";
  return [...screens]
    .map(
      ([id, content]) =>
        `<section id="${id}" tabindex="-1"${id === initial ? "" : " hidden"}>${!inlineError && initial === id ? error : ""}${content}</section>`,
    )
    .join("");
}

const script = `
  document.addEventListener('DOMContentLoaded',()=>{
  const passkey = document.getElementById('passkey-form');
  const policy = document.permissionsPolicy || document.featurePolicy;
  if (passkey && window.isSecureContext && navigator.credentials?.get &&
      window.PublicKeyCredential?.parseRequestOptionsFromJSON && PublicKeyCredential.prototype.toJSON &&
      policy?.allowsFeature?.('publickey-credentials-get')) {
    const key = passkey.querySelector('[data-get-key]');
    const status = passkey.querySelector('[role=status]');
    key.hidden = false;
    let pending;
    const abort=()=>{ pending?.abort(); pending=undefined; key.textContent='使用通行密钥'; };
    document.addEventListener('click', e=>{if (!key.contains(e.target)) abort()}, true);
    window.addEventListener('pagehide',abort);
    document.addEventListener('submit',abort,true);
    key.onclick = async () => {
      if (pending) return abort();
      pending=new AbortController();
      const {signal}=pending;
      key.textContent='取消验证';
      status.hidden=true;
      try {
        const res=await fetch('/api/v1/frame',{
          method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',
          body:new URLSearchParams({flow:passkey.elements.flow.value,action:'passkey-options'}),
          signal:AbortSignal.any([signal,AbortSignal.timeout(12000)])
        });
        if(!res.ok) throw Error();
        const {id,options}=await res.json();
        const publicKey=PublicKeyCredential.parseRequestOptionsFromJSON(options);
        const credential=await navigator.credentials.get({publicKey,signal});
        signal.throwIfAborted();
        if(!credential || passkey.closest('section').hidden) return;
        const assertion=credential.toJSON();
        if(assertion.response.userHandle===null) delete assertion.response.userHandle;
        passkey.addEventListener('formdata', e=>{
          e.formData.set('ticket',id);
          e.formData.set('assertion',JSON.stringify(assertion));
        },{once:true});
        key.disabled=true;
        HTMLFormElement.prototype.submit.call(passkey);
      }catch{
        if(signal.aborted)return;
        abort();
        status.textContent='通行密钥登录未完成，请重试或换一种登录方式。';
        status.hidden=false;
      }
    };
  } else passkey?.remove();
  },{once:true});
  const secret = document.getElementById('secret');
  const reveal = document.querySelector('.reveal');
  function showPassword(visible) {
    secret.type = visible ? 'text' : 'password';
    reveal.setAttribute('aria-label',visible ? '隐藏密码' : '显示密码');
  }
  reveal?.addEventListener('click', () => showPassword(secret.type === 'password'));
  const invalid = document.querySelector('input[aria-invalid]');
  if (invalid) {
    invalid.focus();
    invalid.form.addEventListener('input', () => {
      document.getElementById('frame-error').hidden = true;
      invalid.removeAttribute('aria-invalid');
      invalid.removeAttribute('aria-describedby');
    }, {once:true});
    if (invalid === secret) {
      const login = secret.form.querySelector('button[type=submit]');
      const sync = () => { login.disabled = !secret.form.matches(':valid'); };
      secret.form.addEventListener('input', sync);
      sync();
    }
  }
  function show(next, focus = next) {
    for (const screen of document.querySelectorAll('section')) screen.hidden = screen !== next;
    if (secret) showPassword(false);
    for (const input of document.querySelectorAll('input[type=password],.otp input')) {
      input.value = '';
      input.dispatchEvent(new Event('input', {bubbles:true}));
    }
    window.scrollTo(0,0);
    focus.focus();
  }
  const back = document.querySelector('[data-switch-back]');
  let switchFrom;
  for (const btn of document.querySelectorAll('[data-show]')) {
    btn.addEventListener('click', () => {
      const next = document.getElementById(btn.dataset.show);
      if (!next) return;
      if (next.id === 'switch') {
        switchFrom = btn;
        show(next, back);
      } else show(next);
    });
  }
  function cancelSwitch() {
    if (!switchFrom) return;
    show(switchFrom.closest('section'), switchFrom);
    switchFrom = undefined;
  }
  back?.addEventListener('click', cancelSwitch);
  document.addEventListener('keydown', event => {
    if (switchFrom && event.key === 'Escape' && !event.isComposing) {
      event.preventDefault();
      cancelSwitch();
    }
  });
  for (const field of document.querySelectorAll('.otp input')) {
    field.addEventListener('paste', event => {
      const digits = event.clipboardData?.getData('text/plain').normalize('NFKC').replace(/[^0-9]/g,'');
      if (digits?.length !== 6) return;
      event.preventDefault();
      field.value = digits;
      field.dispatchEvent(new Event('input', {bubbles:true}));
    });
    field.addEventListener('input', () => {
      field.value = field.value.replace(/[^0-9]/g,'').slice(0,6);
      field.parentNode.querySelectorAll('span').forEach((cell,i) => cell.textContent = field.value[i] || '');
    });
  }
  const resend = document.querySelector('[data-resend]');
  if (resend) {
    const label = resend.textContent;
    const deadline = Date.now() + Number(resend.dataset.resend);
    function update() {
      const left = Math.max(0, deadline - Date.now());
      resend.disabled = left > 0;
      resend.textContent = left ? Math.ceil(left / 1000) + ' 秒后可重新发送' : label;
      if (left) setTimeout(update, left % 1000 || 1000);
    }
    update();
  }
  for (const btn of document.querySelectorAll('[data-reload]')) {
    btn.addEventListener('click', () => location.reload());
  }
  document.addEventListener('submit', event => {
    if (document.body.hasAttribute('aria-busy')) event.preventDefault();
    else document.body.setAttribute('aria-busy','true');
  });
  window.addEventListener('pageshow',event => {
    document.body.removeAttribute('aria-busy');
    if (event.persisted) document.querySelector('article').textContent='请关闭登录框，回到原应用重新登录。';
  });
`;

export function embeddedPage(app: FrameApp, view: FrameView, status = 200) {
  const url = new URL(app.callback);
  if (
    url.protocol !== "https:" ||
    url.origin + url.pathname !== app.callback ||
    /[*;,\s]/.test(app.callback)
  )
    throw new TypeError("Invalid callback");
  const nonce = randomBytes(18).toString("base64");
  const { step } = view;
  const challenge = step?.stage === "totp" || view.panel === "factor";
  return new Response(
    `<!doctype html><html lang="zh-CN"><head>
    <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>SEER Authority · 登录</title><style nonce="${nonce}">${styles}${challenge ? factorStyles : ""}</style></head><body><main>
    ${step ? `<form id="cancel" method="post" action="/api/v1/frame" hidden>${hidden("flow", step.id)}${hidden("action", "cancel")}</form>` : ""}
    <header><span class="tile">${icon(app.managed ? "flask" : "book")}</span>
    <span class="stack"><bdi>${esc(app.name)}</bdi><small><bdi dir="ltr">${esc(url.host)}</bdi></small></span>
    ${step ? `<button form="cancel" type="submit" aria-label="关闭" class="close">${icon("close")}</button>` : ""}</header>
    <article>${panels(app, view)}</article>
    <footer>${icon("flower")}由 SEER Authority 验证</footer>
    </main><script nonce="${nonce}">${script}${challenge ? factorScript : ""}</script></body></html>`,
    {
      status,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "private, no-store",
        "referrer-policy": "strict-origin",
        "x-content-type-options": "nosniff",
        "content-security-policy": [
          "default-src 'none'",
          "base-uri 'none'",
          "img-src 'self'",
          ...(challenge || step?.stage === "login" ? ["connect-src 'self'"] : []),
          step ? `form-action 'self' ${app.callback}` : "form-action 'none'",
          `frame-ancestors ${url.origin}`,
          `style-src 'nonce-${nonce}'`,
          `script-src 'nonce-${nonce}'`,
        ].join("; "),
      },
    },
  );
}
