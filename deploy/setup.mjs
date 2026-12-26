import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const dir = fileURLToPath(new URL("./", import.meta.url));
const state = join(dir, ".state");
const file = (path) => join(state, path);
const put = (path, data) => writeFileSync(file(path), data, { flag: "wx", mode: 0o600 });
const random = () => randomBytes(36).toString("base64url");
const openssl = (...args) => execFileSync("openssl", args, { cwd: state, stdio: "ignore" });

function ca(name) {
  const path = "authority/" + name;
  openssl("req", "-x509", "-newkey", "rsa:3072", "-sha256", "-nodes", "-days", "1825",
    "-subj", "/CN=SEER " + name + " root", "-addext", "basicConstraints=critical,CA:true",
    "-addext", "keyUsage=critical,keyCertSign,cRLSign", "-keyout", path + ".key", "-out", path + ".ca");
  if (name !== "tls") copyFileSync(file(path + ".ca"), file("edge/" + name + ".ca"));
}

function leaf(role, issuer, host) {
  const path = (host ? "edge/" : "clients/") + role;
  const ext = "authority/" + role + ".ext";
  put(ext, [
    "basicConstraints=critical,CA:false",
    "keyUsage=critical,digitalSignature,keyEncipherment",
    "extendedKeyUsage=" + (host ? "serverAuth" : "clientAuth"),
    host ? "subjectAltName=DNS:" + host : "",
    "",
  ].join("\n"));
  openssl("req", "-newkey", "rsa:2048", "-nodes", "-sha256", "-subj", "/CN=" + (host || role),
    "-keyout", path + ".key", "-out", path + ".csr");
  openssl("x509", "-req", "-days", "90", "-sha256", "-in", path + ".csr",
    "-CA", "authority/" + issuer + ".ca", "-CAkey", "authority/" + issuer + ".key",
    "-set_serial", "0x" + randomBytes(16).toString("hex"), "-extfile", ext, "-out", path + ".crt");
}

function origin(value) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.origin !== value || url.port === "0" ||
      url.hostname.length > 253 ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(url.hostname))
    throw new Error();
  return url;
}

try {
  process.umask(0o077);
  const { values } = parseArgs({ options: { origin: { type: "string" }, service: { type: "string" } } });
  const pub = origin(values.origin);
  const service = origin(values.service ?? "https://access." + pub.hostname);
  const uid = process.getuid();
  const gid = process.getgid();
  if (!uid || !gid || pub.hostname === service.hostname || existsSync(state) || existsSync(join(dir, ".env")))
    throw new Error();
  opensslVersion();
  mkdirSync(state, { mode: 0o700 });
  for (const kind of ["authority", "web", "edge", "db", "migrate", "keys", "operator", "mail", "clients", "bootstrap"])
    mkdirSync(file(kind), { mode: 0o700 });
  for (const kind of ["tls", "private", "service", "ops"]) ca(kind);
  leaf("public", "tls", pub.hostname);
  leaf("service", "tls", service.hostname);
  for (const kind of ["private", "service", "ops"]) leaf(kind + "-client", kind);

  // The database administrator never has an application connection string.
  put("db/password", random());
  for (const role of ["migrate", "web", "keys", "operator", "mail", "backup"]) {
    const password = random();
    put("db/" + role, password);
    if (role !== "backup")
      put(role + "/DATABASE_URL", `postgresql://seer_${role}:${password}@db:5432/authority`);
  }
  put("web/BETTER_AUTH_SECRET", random());
  for (const name of ["SEER_PRIVATE_INGRESS_KEY", "SEER_SERVICE_INGRESS_KEY"]) {
    const key = random();
    for (const role of ["web", "edge"]) put(role + "/" + name, key);
  }
  writeFileSync(join(dir, ".env"), [
    "COMPOSE_PROJECT_NAME=seer-" + randomBytes(8).toString("hex"),
    "BETTER_AUTH_URL=" + pub.origin, "SEER_SERVICE_ORIGIN=" + service.origin,
    "SEER_UID=" + uid, "SEER_GID=" + gid, "SEER_SMTP_HOST=", "SEER_SMTP_PORT=", "",
  ].join("\n"), { mode: 0o600, flag: "wx" });
  console.log("Prepared isolated state. Configure SMTP and replace lab TLS before opening traffic.");
} catch {
  console.error("Setup failed. Use a non-root user, OpenSSL 3+, fresh state and --origin https://id.example.com without a trailing slash. Existing files are not replaced.");
  process.exitCode = 1;
}

function opensslVersion() {
  const version = execFileSync("openssl", ["version"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  if (!/^OpenSSL (?:[3-9]|\d{2,})\./.test(version)) throw new Error();
}
