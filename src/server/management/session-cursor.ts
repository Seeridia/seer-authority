import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import { ref } from "../admin/history";
import { keyed } from "../identity/common";

export function sessionCursor(secret: string, path: string) {
  // Scope the authenticated ciphertext to the endpoint and its app or user.
  const key = keyed(secret, `management.session-cursor.v1.${path}`);
  return {
    async encode(position: string) {
      // As in browser-step, convert Better Auth's hex to compact base64url.
      const sealed = await symmetricEncrypt({ key, data: position });
      return ref.parse(Buffer.from(sealed, "hex").toString("base64url"));
    },
    async decode(cursor: string) {
      const bytes = Buffer.from(cursor, "base64url");
      if (bytes.toString("base64url") !== cursor) return;
      try {
        return await symmetricDecrypt({ key, data: bytes.toString("hex") });
      } catch {
        return;
      }
    },
  };
}
