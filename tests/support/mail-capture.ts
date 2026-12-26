import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import type { Socket } from "node:net";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { createServer, type TLSSocket } from "node:tls";
import type { Mail } from "@/server/identity/mail";

type Kind = Mail["kind"] | "otp";
type Fault = "reject" | "disconnect" | "silent";
type Delivery = {
  from: string;
  to: string;
  kind: Kind;
  subject: string;
  text: string;
  html: string;
  url?: string;
  code?: string;
};

const titles = {
  verify: "确认注册邮箱",
  otp: "验证你的邮箱",
  change: "确认新邮箱",
  github: "确认绑定 GitHub",
  reset: "重置密码",
  "password-changed": "密码已更改",
  "email-changed": "邮箱已更改",
  "factor-changed": "安全验证方式已更改",
  "new-login": "新设备登录提醒",
} satisfies Record<Kind, string>;

function certificate() {
  // Both PEM blocks go to a private pipe. No key files or global trust changes.
  const { status, stdout } = spawnSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:prime256v1",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=smtp.authority.test",
      "-addext",
      "subjectAltName=DNS:smtp.authority.test",
      "-keyout",
      "-",
      "-out",
      "-",
    ],
    {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      env: { PATH: process.env.PATH, NODE_ENV: "test" },
    },
  );
  const cert = stdout?.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/)?.[0];
  const key = cert && stdout.replace(cert, "").trim();
  if (status || !key || !cert) throw new Error("Mail capture requires OpenSSL with -addext");
  return { key, cert };
}

// Decode only the UTF-8 multipart/alternative format produced by our mailer.
function decode(raw: string, from: string, to: string): Delivery | undefined {
  const end = raw.indexOf("\r\n\r\n");
  const headers = raw.slice(0, end).replace(/\r\n[ \t]+/g, " ");
  const boundary = /^Content-Type: multipart\/alternative;\s*boundary="([^"]+)"/im.exec(
    headers,
  )?.[1];
  const subject = /^Subject: (.+)$/im
    .exec(headers)?.[1]
    ?.replace(/\?=\s+=\?/g, "?==?")
    .replace(/=\?utf-8\?b\?([^?]+)\?=/gi, (_, part: string) =>
      Buffer.from(part, "base64").toString(),
    );
  const kind = (Object.keys(titles) as Kind[]).find(
    (k) => subject === `SEER Authority · ${titles[k]}`,
  );
  if (
    !boundary ||
    !kind ||
    !subject ||
    !headers.includes(`<${from}>`) ||
    !headers.split("\r\n").includes(`To: ${to}`) ||
    /^(?:Bcc|Cc):/im.test(headers)
  )
    return;

  const parts = raw.slice(end + 4).split(`--${boundary}`);
  function body(part: string | undefined, type: string) {
    if (!part) return;
    const [fields, data] = part.split("\r\n\r\n");
    if (
      !fields?.toLowerCase().includes(`content-type: text/${type}; charset=utf-8`) ||
      !/content-transfer-encoding: base64/i.test(fields) ||
      !data
    )
      return;
    return Buffer.from(data, "base64").toString();
  }
  const text = body(parts[1], "plain");
  // Nodemailer nests inline images next to the HTML part in multipart/related.
  const related = parts[2];
  const inline = /^Content-Type: multipart\/related;[\s\S]*?boundary="([^"]+)"/im.exec(
    related ?? "",
  )?.[1];
  if (!inline || !related) return;
  const group = related.split(`--${inline}`);
  if (group.length !== 5) return;
  for (const [index, id] of ["brand", "visual"].entries()) {
    const image = group[2 + index];
    if (
      !image?.includes(`Content-ID: <${id}@seer>`) ||
      !image.includes(id === "brand" ? "Content-Type: image/png" : "Content-Type: image/svg+xml") ||
      !image.includes("Content-Disposition: inline")
    )
      return;
  }
  const html = body(group[1], "html");
  if (!text || !html || parts.length !== 4) return;
  const url = text.match(
    /^https:\/\/authority\.test:\d+\/(?:verify-email|reset-password|account\/confirm-github)#token=[\w-]{43}$/m,
  )?.[0];
  if ((kind === "verify" || kind === "change" || kind === "reset" || kind === "github") && !url)
    return;
  const code = kind === "otp" ? text.match(/验证码为 (\d{6})。/)?.[1] : undefined;
  if (kind === "otp" && (!code || !html.includes(code) || url)) return;
  return { from, to, kind, subject, text, html, url, code };
}

export async function startMailCapture() {
  const tls = certificate();
  const pass = randomBytes(32).toString("base64url");
  const user = "mailer@authority.test";
  const auth = Buffer.from(`\0${user}\0${pass}`).toString("base64");
  const deliveries: Delivery[] = [];
  const sockets = new Set<Socket>();
  let connections = 0;
  let next: Fault | undefined;

  async function receive(socket: TLSSocket) {
    const fault = next;
    next = undefined;
    if (fault === "silent") return;
    socket.write("220 smtp.authority.test ESMTP\r\n");
    const lines = createInterface({ input: socket, crlfDelay: Infinity });
    let authenticated = false;
    let from = "";
    let to = "";
    let data: string[] | undefined;
    for await (const line of lines) {
      if (data) {
        if (line !== ".") {
          data.push(line.replace(/^\.\./, "."));
          continue;
        }
        if (fault === "disconnect") return socket.destroy();
        if (fault === "reject") return socket.end(`550 Rejected recipient ${to}\r\n`);
        const mail = decode(data.join("\r\n"), from, to);
        if (!mail) return socket.end("554 Unexpected MIME message\r\n");
        deliveries.push(mail);
        return socket.end("250 Accepted\r\n");
      }
      if (line.startsWith("EHLO ")) socket.write("250-smtp.authority.test\r\n250 AUTH PLAIN\r\n");
      else if (line.startsWith("AUTH PLAIN ")) {
        if (line !== `AUTH PLAIN ${auth}`) return socket.end("535 Authentication rejected\r\n");
        authenticated = true;
        socket.write("235 Authenticated\r\n");
      } else if (authenticated && line === `MAIL FROM:<${user}>`) {
        from = user;
        socket.write("250 OK\r\n");
      } else if (from && !to && /^RCPT TO:<[^<>]+>$/.test(line)) {
        to = line.slice(9, -1);
        socket.write("250 OK\r\n");
      } else if (to && line === "DATA") {
        data = [];
        socket.write("354 Send data\r\n");
      } else return socket.end("503 Unexpected command\r\n");
    }
  }

  const server = createServer({ ...tls, minVersion: "TLSv1.2" }, (socket) => {
    socket.on("error", () => socket.destroy());
    receive(socket).catch(() => socket.destroy());
  });
  server.on("connection", (socket) => {
    connections++;
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    socket.setTimeout(15000, () => socket.destroy());
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Mail capture requires loopback TCP");

  async function waitFor(
    to: string,
    kind: "otp",
    timeoutMs?: number,
  ): Promise<Delivery & { code: string }>;
  async function waitFor(
    to: string,
    kind: "verify" | "change" | "reset" | "github",
    timeoutMs?: number,
  ): Promise<Delivery & { url: string }>;
  async function waitFor(to: string, kind: Kind, timeoutMs?: number): Promise<Delivery>;
  async function waitFor(to: string, kind: Kind, timeoutMs = 5000) {
    const deadline = Date.now() + timeoutMs;
    do {
      const index = deliveries.findIndex((mail) => mail.to === to && mail.kind === kind);
      if (index >= 0) return deliveries.splice(index, 1)[0] as Delivery;
      if (!server.listening) throw new Error("Mail capture closed");
      await delay(20);
    } while (Date.now() < deadline);
    throw new Error("Mail capture timed out");
  }

  return {
    env: {
      SEER_TEST_SMTP_PORT: String(address.port),
      SEER_TEST_SMTP_CA: tls.cert,
      SEER_TEST_SMTP_PASSWORD: pass,
    },
    get connections() {
      return connections;
    },
    get active() {
      return sockets.size;
    },
    get pending() {
      return deliveries.length;
    },
    failNext(fault: Fault) {
      next = fault;
    },
    waitFor,
    // Only the in-process demo controller can read this inbox. No HTTP
    // surface, files, terminal output or real mail addresses are involved.
    async latestMail(timeoutMs = 3500) {
      const deadline = Date.now() + timeoutMs;
      do {
        const index = deliveries.findLastIndex(
          (item) => !!(item.url || item.code) && item.to.endsWith("@example.test"),
        );
        if (index >= 0) {
          const mail = deliveries[index];
          deliveries.splice(0, index + 1);
          return mail;
        }
        if (!server.listening) return;
        await delay(40);
      } while (Date.now() < deadline);
    },
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((done) => server.close(() => done()));
      deliveries.length = 0;
    },
  };
}
