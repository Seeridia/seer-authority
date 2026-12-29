import { X509Certificate } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createTransport } from "nodemailer";
import { z } from "zod";

export type Mail =
  | { to: string; kind: "verify"; code: string }
  | { to: string; kind: "verify" | "change" | "reset" | "github"; url: string }
  | { to: string; kind: "password-changed" | "email-changed" | "factor-changed" }
  | { to: string; kind: "new-login"; device: string; at: string };

export type Mailer = (message: Mail) => Promise<void>;

const address = z.email().max(254);
const opaque = /^[A-Za-z0-9_-]{43}$/;
const templates: Record<Mail["kind"], { title: string; body: string; path?: string }> = {
  verify: {
    title: "确认注册邮箱",
    body: "请在 15 分钟内确认这个邮箱，再为你的 SEER 账户设置密码。",
    path: "/verify-email",
  },
  github: {
    title: "确认绑定 GitHub",
    body: "请在 5 分钟内用发起关联的浏览器确认。若非本人操作，请立即从常用入口登录 SEER，检查账户安全设置。",
    path: "/account/confirm-github",
  },
  change: {
    title: "确认新邮箱",
    body: "请在 15 分钟内确认新的登录邮箱。完成后，所有设备将退出登录。",
    path: "/verify-email",
  },
  reset: {
    title: "重置密码",
    body: "你申请了重设 SEER 密码。请在 15 分钟内使用下方链接设置新密码。完成后，所有设备将退出登录。",
    path: "/reset-password",
  },
  "password-changed": { title: "密码已更改", body: "你的账户已设置新密码。" },
  "email-changed": { title: "邮箱已更改", body: "你的账户已更换登录邮箱。" },
  "new-login": {
    title: "登录提醒",
    body: "请核对本次登录的时间和设备。你可以在个人中心的「设备与会话」中退出陌生设备。",
  },
  "factor-changed": { title: "安全验证方式已更改", body: "你的账户已更新安全验证方式。" },
};

function render(message: Mail, origin: string) {
  if (!address.safeParse(message.to).success || !Object.hasOwn(templates, message.kind))
    throw new Error("Invalid mail");
  const otp = "code" in message;
  if (
    otp &&
    (message.kind !== "verify" ||
      typeof message.code !== "string" ||
      !/^\d{6}$/.test(message.code) ||
      "url" in message)
  )
    throw new Error("Invalid mail");
  const {
    title,
    body: template,
    path,
  } = otp
    ? {
        title: "验证你的邮箱",
        body: "请回到发起验证的页面输入最新验证码。验证码有效期最长为 5 分钟。绑定邮箱时，重发不会延长有效期。",
        path: undefined,
      }
    : templates[message.kind];
  let body = template;
  if (message.kind === "new-login") {
    if (
      !z.iso.datetime().safeParse(message.at).success ||
      !z
        .string()
        .regex(/^[A-Za-z0-9 ·未知设备]{1,40}$/)
        .safeParse(message.device).success
    )
      throw new Error("Invalid mail");
    const time = new Date(message.at).toLocaleString("zh-CN", {
      timeZone: "Asia/Shanghai",
      dateStyle: "medium",
      timeStyle: "short",
      hour12: false,
    });
    body = `${time}（北京时间） · ${message.device}。${template}`;
  }
  const url = "url" in message ? message.url : undefined;
  if (path) {
    const prefix = `${origin}${path}#token=`;
    if (
      typeof url !== "string" ||
      !url.startsWith(prefix) ||
      !opaque.test(url.slice(prefix.length))
    )
      throw new Error("Invalid mail");
  } else if ("url" in message) throw new Error("Invalid mail");

  const note = otp
    ? "验证码仅供本人使用，请勿转发。没有申请验证码？请忽略这封邮件。"
    : url
      ? "链接仅供本人使用，请勿转发。若非本人操作，请勿打开链接。"
      : "若非本人操作，请立即从常用入口登录 SEER Authority，检查账户安全设置并联系管理员。";
  const subject = `SEER Authority · ${title}`;
  const text = [subject, otp && `验证码为 ${message.code}。`, body, url, note]
    .filter(Boolean)
    .join("\n\n");
  const heading = otp
    ? title
    : message.kind === "verify"
      ? "确认你的邮箱地址"
      : message.kind === "reset"
        ? "重设你的密码"
        : title;
  const button =
    message.kind === "verify" ? "确认邮箱并继续" : message.kind === "reset" ? "重设密码" : title;
  const action = otp
    ? `<p style="font:600 30px/1.5 monospace;letter-spacing:5px;text-align:center;color:#1e53b0">${message.code}</p>`
    : url
      ? `<p style="margin:24px 0 18px"><a href="${url}" style="display:block;background:#1e53b0;color:#fff;font-size:15px;font-weight:500;text-align:center;line-height:24px;padding:12px 20px;border-radius:40px;text-decoration:none">${button}</a></p>
    <p style="font-size:13px;color:#505b6d">如重复申请，请使用最新一封邮件中的链接。</p>`
      : "";
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${subject}</title></head>
<body style="margin:0;color:#121317;font:16px/1.65 'PingFang SC','Microsoft YaHei',sans-serif;background:#f5f7f6">
  <div style="padding:32px 12px">
    <main style="max-width:598px;margin:0 auto;background:#fff;border:1px solid #dfe6e3;border-radius:24px;overflow:hidden">
      <div style="text-align:center;padding:14px 0"><img src="cid:brand@seer" alt="SEER Authority" width="197" height="62" style="display:block;margin:auto;border:0;color:#0f203d"></div>
      <img src="cid:visual@seer" alt="" width="598" height="134" style="display:block;width:100%;height:134px;object-fit:cover;object-position:center;border:0;background:#dbe3f2">
      <div style="padding:30px 7.25%">
        <h1 style="font-size:25px;line-height:1.4;margin:0 0 18px">${heading}</h1>
        <p style="margin:0">${body}</p>${action}
        <p style="border-top:1px solid #dfe6e3;padding-top:16px;margin:23px 0 0;color:#505b6d;font-size:13px">${note}</p>
      </div>
    </main>
    <p style="text-align:center;margin:20px 0 0;color:#505b6d;font-size:12px">SEER Authority · 这是一封自动发送的邮件，请勿直接回复。</p>
  </div>
</body></html>`;
  return { subject, text, html };
}

// Inline the two static, local brand assets. Opening mail never contacts a
// tracking host. Message input cannot select a path, a CID or a remote URL.
async function mailArtwork() {
  const assets = join(process.cwd(), "public", "visuals");
  const [brand, visual] = await Promise.all([
    readFile(join(assets, "brand-header.png")),
    readFile(join(assets, "a-wide.svg")),
  ]);
  return [
    { filename: "seer.png", content: brand, cid: "brand@seer", contentType: "image/png" },
    { filename: "visual.svg", content: visual, cid: "visual@seer", contentType: "image/svg+xml" },
  ];
}

function captureCertificate(pem: string | undefined) {
  if (!pem) return false;
  try {
    const cert = new X509Certificate(pem);
    return cert.toString().trim() === pem.trim() && cert.checkHost("smtp.authority.test");
  } catch {
    return false;
  }
}

function configuration(env: NodeJS.ProcessEnv, origin: string) {
  const generic = ["SEER_SMTP_USER", "SEER_SMTP_PASSWORD", "SEER_SMTP_HOST", "SEER_SMTP_PORT"].some(
    (k) => Boolean(env[k]),
  );
  const user = generic ? env.SEER_SMTP_USER : env.FEISHU_SMTP_USER;
  const pass = generic ? env.SEER_SMTP_PASSWORD : env.FEISHU_SMTP_PASSWORD;
  const host = generic ? env.SEER_SMTP_HOST : "smtp.feishu.cn";
  const tlsPort = (generic && env.SEER_SMTP_PORT) || "465";
  const port = env.SEER_TEST_SMTP_PORT;
  const ca = env.SEER_TEST_SMTP_CA;
  const labPass = env.SEER_TEST_SMTP_PASSWORD;
  const lab = port !== undefined || ca !== undefined || labPass !== undefined;
  if (!lab && !generic && !user && !pass) return;
  if (generic && (lab || env.FEISHU_SMTP_USER || env.FEISHU_SMTP_PASSWORD))
    throw new Error("Invalid SMTP configuration");

  const issuer = URL.parse(origin);
  // Only the canonical HTTPS origin and a restricted token alphabet enter the HTML.
  if (issuer?.protocol !== "https:" || issuer.origin !== origin || /["'<>&]/.test(origin))
    throw new Error("Invalid SMTP configuration");
  if (lab) {
    // The standalone browser lab also runs with NODE_ENV=production. It has its
    // own issuer, credentials and trust root, and cannot supply a destination.
    if (
      user ||
      pass ||
      issuer.hostname !== "authority.test" ||
      !issuer.port ||
      !port ||
      !/^[1-9]\d{3,4}$/.test(port) ||
      Number(port) < 1024 ||
      Number(port) > 65535 ||
      !captureCertificate(ca) ||
      !labPass ||
      !opaque.test(labPass)
    )
      throw new Error("Invalid SMTP configuration");
    return {
      host: "127.0.0.1",
      port: Number(port),
      name: issuer.hostname,
      auth: { user: "mailer@authority.test", pass: labPass },
      tls: { servername: "smtp.authority.test", ca },
    };
  }
  if (
    issuer.hostname === "authority.test" ||
    !host ||
    host.length > 253 ||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(host) ||
    !/^[1-9]\d{0,4}$/.test(tlsPort) ||
    Number(tlsPort) > 65535 ||
    !user ||
    !address.safeParse(user).success ||
    !pass?.trim() ||
    /[\r\n\0]/.test(pass)
  )
    throw new Error("Invalid SMTP configuration");
  return {
    host,
    port: Number(tlsPort),
    name: issuer.hostname,
    auth: { user, pass },
    tls: { servername: host },
  };
}

function smtp(env: NodeJS.ProcessEnv, origin: string) {
  const config = configuration(env, origin);
  if (!config) return;
  const transport = createTransport({
    ...config,
    secure: true,
    tls: { ...config.tls, minVersion: "TLSv1.2", rejectUnauthorized: true },
    forceAuth: true,
    dnsTimeout: 3000,
    connectionTimeout: 6000,
    greetingTimeout: 3000,
    socketTimeout: 5000,
    disableFileAccess: true,
    disableUrlAccess: true,
    logger: false,
    debug: false,
  });
  return { config, transport };
}

export async function verifySmtp(env: NodeJS.ProcessEnv, origin: string) {
  const smtpClient = smtp(env, origin);
  if (!smtpClient) return false;
  try {
    return await smtpClient.transport.verify();
  } catch {
    return false;
  } finally {
    smtpClient.transport.close();
  }
}

export function mailerFromEnv(env: NodeJS.ProcessEnv, origin: string): Mailer | undefined {
  const smtpClient = smtp(env, origin);
  if (!smtpClient) return;
  const { config, transport } = smtpClient;
  return async (message) => {
    const content = render(message, origin);
    try {
      await transport.sendMail({
        ...content,
        attachments: await mailArtwork(),
        from: { name: "SEER Authority", address: config.auth.user },
        to: message.to,
        maxRecipients: 1,
        textEncoding: "base64",
        signal: AbortSignal.timeout(12000),
      });
    } catch {
      // The provider response can echo recipient addresses or authentication data.
      throw new Error("Mail delivery failed");
    }
  };
}
