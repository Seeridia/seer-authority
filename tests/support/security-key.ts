import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { isoCBOR } from "@simplewebauthn/server/helpers";

const hash = (value: string | Buffer) => createHash("sha256").update(value).digest();

type Options = { id: string; options: { challenge: string } };
type Context = { origin?: string; topOrigin?: string; crossOrigin?: boolean };

// A local single-device authenticator. Verify both ceremonies with the real
// server library, including the COSE public key, signed client data and counter.
export function hardwareKey(origin: string) {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk = publicKey.export({ format: "jwk" });
  const credential = randomBytes(32);
  const id = credential.toString("base64url");
  const common = {
    id,
    rawId: id,
    type: "public-key",
    authenticatorAttachment: "cross-platform",
    clientExtensionResults: {},
  };
  const rp = hash(new URL(origin).hostname);
  const client = (type: string, challenge: string, context?: Context) =>
    Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false, ...context }));
  let counter = 0;
  function register(input: Options, context?: Context, flags = 0x45) {
    const key = isoCBOR.encode(
      new Map<number, number | Uint8Array>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, Buffer.from(jwk.x ?? "", "base64url")],
        [-3, Buffer.from(jwk.y ?? "", "base64url")],
      ]),
    );
    const authData = Buffer.concat([
      rp,
      Buffer.from([flags, 0, 0, 0, 0]),
      Buffer.alloc(16),
      Buffer.from([0, credential.length]),
      credential,
      key,
    ]);
    const attestation = isoCBOR.encode(
      new Map<string, string | Uint8Array | Map<string, string>>([
        ["fmt", "none"],
        ["attStmt", new Map()],
        ["authData", authData],
      ]),
    );
    return {
      id: input.id,
      response: {
        ...common,
        response: {
          attestationObject: Buffer.from(attestation).toString("base64url"),
          clientDataJSON: client("webauthn.create", input.options.challenge, context).toString(
            "base64url",
          ),
          transports: ["usb"],
        },
      },
    };
  }
  function authenticate(input: Options, context?: Context, count = ++counter, flags = 0x05) {
    const data = client("webauthn.get", input.options.challenge, context);
    const number = Buffer.alloc(4);
    number.writeUInt32BE(count);
    const authData = Buffer.concat([rp, Buffer.from([flags]), number]);
    const signature = sign("sha256", Buffer.concat([authData, hash(data)]), privateKey);
    return {
      id: input.id,
      response: {
        ...common,
        response: {
          authenticatorData: authData.toString("base64url"),
          clientDataJSON: data.toString("base64url"),
          signature: signature.toString("base64url"),
        },
      },
    };
  }
  return { id, register, authenticate };
}
