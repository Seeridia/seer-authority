import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "../access/eligibility";
import type { Plan } from "../admin/commands";
import {
  type VerificationMethod,
  verificationMethods,
  verificationSettings,
} from "../db/verification-schema";

const fields = {
  platformDefault: verificationSettings.platformDefault,
  version: verificationSettings.version,
};
const singleton = eq(verificationSettings.id, 1);
export const settingsInput = z.strictObject({ platformDefault: z.enum(verificationMethods) });

export async function readVerificationSettings(tx: Tx) {
  const [row] = await tx.select(fields).from(verificationSettings).where(singleton);
  if (!row) throw new Error("Verification settings unavailable");
  return row;
}

export async function changeVerificationSettings(
  tx: Tx,
  platformDefault: VerificationMethod,
  version: number,
) {
  const [row] = await tx
    .update(verificationSettings)
    .set({ platformDefault, version: version + 1 })
    .where(and(singleton, eq(verificationSettings.version, version)))
    .returning(fields);
  return row;
}

export async function planVerificationSettings(
  tx: Tx,
  platformDefault: VerificationMethod,
): Promise<Plan> {
  const { version } = await readVerificationSettings(tx);
  return {
    action: "verification.update",
    target: "verification",
    requireNewCode: true,
    version,
    async perform() {
      const data = await changeVerificationSettings(tx, platformDefault, version);
      if (!data) throw new Error("Verification settings changed concurrently");
      return { status: 200, data };
    },
  };
}
