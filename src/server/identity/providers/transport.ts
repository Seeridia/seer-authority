import dns from "node:dns";
import https from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";

const privateNetworks = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const)
  privateNetworks.addSubnet(address, prefix);
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
privateNetworks.addSubnet("2001::", 23, "ipv6");
privateNetworks.addSubnet("2001:db8::", 32, "ipv6");
privateNetworks.addSubnet("2002::", 16, "ipv6");
privateNetworks.addSubnet("3fff::", 20, "ipv6");

// Check the exact addresses supplied to the socket. A separate DNS preflight
// would allow the host to resolve to an internal address on the second lookup.
const publicLookup: LookupFunction = (hostname, options, done) => {
  dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return done(error, "");
    const first = addresses[0];
    if (
      !first ||
      addresses.some(({ address, family }) =>
        family === 4
          ? privateNetworks.check(address)
          : !globalV6.check(address, "ipv6") || privateNetworks.check(address, "ipv6"),
      )
    )
      return done(new Error("Invalid OIDC destination"), "");
    if (options.all) done(null, addresses);
    else done(null, first.address, first.family);
  });
};

export function validIssuer(value: string) {
  const url = URL.parse(value);
  return (
    !!url &&
    url.protocol === "https:" &&
    !url.port &&
    !url.username &&
    !url.password &&
    (url.origin === value || url.origin + url.pathname === value) &&
    !isIP(url.hostname.replace(/^\[|\]$/g, "")) &&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*$/.test(url.hostname) &&
    !/\.(?:localhost|local|internal|home|lan)$/.test(url.hostname)
  );
}

export async function request(
  endpoint: string,
  signal: AbortSignal,
  form?: URLSearchParams,
  authorization?: string,
) {
  if (!validIssuer(endpoint)) throw new Error("Invalid OIDC endpoint");
  const response = await new Promise<import("node:http").IncomingMessage>((resolve, reject) => {
    const req = https.request(
      endpoint,
      {
        agent: false,
        lookup: publicLookup,
        signal,
        method: form ? "POST" : "GET",
        headers: {
          accept: "application/json, application/jwk-set+json",
          ...(form && { "content-type": "application/x-www-form-urlencoded" }),
          ...(authorization && { authorization }),
        },
      },
      resolve,
    );
    req.on("error", reject);
    req.end(form?.toString());
  });
  // Never follow redirects, including for discovery and key retrieval.
  if (response.statusCode !== 200) {
    response.destroy();
    throw new Error("Unexpected OIDC response");
  }
  let bytes = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of response) {
    bytes += chunk.length;
    if (bytes > 256 * 1024) throw new Error("Oversized OIDC response");
    chunks.push(chunk);
  }
  return new Response(Buffer.concat(chunks));
}
