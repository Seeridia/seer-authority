import { X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { createGateway } from "../ops/gateway.mjs";

export function listeners(read, env, upstreamPort) {
  const pub = new URL(env.BETTER_AUTH_URL);
  const service = new URL(env.SEER_SERVICE_ORIGIN);
  if (pub.origin !== env.BETTER_AUTH_URL || service.origin !== env.SEER_SERVICE_ORIGIN ||
      pub.protocol !== "https:" || service.protocol !== "https:" ||
      pub.hostname === service.hostname || pub.hostname.endsWith(".") || service.hostname.endsWith("."))
    throw new Error();
  const privateKey = read("SEER_PRIVATE_INGRESS_KEY");
  const serviceKey = read("SEER_SERVICE_INGRESS_KEY");
  if (privateKey === serviceKey || [privateKey, serviceKey].some(k => !/^[\x21-\x7e]{32,256}$/.test(k)))
    throw new Error();
  const roots = ["private", "service", "ops"].map(role => {
    const pem = read(role + ".ca");
    const root = new X509Certificate(pem);
    if (!root.ca || root.toString().trim() !== pem.trim() ||
        root.validFromDate > new Date() || root.validToDate <= new Date()) throw new Error();
    return root.publicKey.export({ type: "spki", format: "der" }).toString("base64");
  });
  if (new Set(roots).size !== roots.length) throw new Error();
  return [
    ["public", 8443, pub], ["private", 8444, pub, privateKey],
    ["service", 9443, service, serviceKey], ["ops", 9444, service, serviceKey],
  ].map(([edge, port, url, proof]) => ({
    edge, port, listener: createGateway(edge, url, proof, read, upstreamPort),
  }));
}

if (import.meta.main) {
  try {
    const read = name => readFileSync("/run/secrets/" + name, "utf8").trimEnd();
    for (const { port, listener } of listeners(read, process.env, 3000)) {
      listener.once("error", () => process.exit(1));
      listener.listen(port, "0.0.0.0");
    }
  } catch {
    console.error("Invalid self-hosted TLS configuration");
    process.exit(1);
  }
}
