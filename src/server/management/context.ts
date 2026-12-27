import type { Acting } from "../admin/session";
import type { personalToken } from "../db/management-schema";

// Console and PAT requests share the domain logic. A bearer token can never
// stand in for an authenticated browser device or a fresh step-up proof.
export type ManagementContext = Pick<Acting, "app" | "tx" | "userId" | "requestId" | "req"> & {
  device?: Acting["device"];
};
export type Token = typeof personalToken.$inferSelect;
export type Access = ManagementContext & { token: Token; name: string; source: string };
