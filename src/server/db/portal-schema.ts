import { boolean, pgTable, primaryKey, text } from "drizzle-orm/pg-core";
import { oauthClient, user } from "./auth-schema";

const owner = () =>
  text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" });

// Keep a small, re-encoded avatar out of authentication cookies and ID tokens.
export const portalPreference = pgTable("portal_preference", {
  userId: owner().primaryKey(),
  avatar: text("avatar"),
  loginAlerts: boolean("login_alerts").notNull().default(false),
});

export const portalFavorite = pgTable(
  "portal_favorite",
  {
    userId: owner(),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
  },
  (table) => [primaryKey({ columns: [table.userId, table.clientId] })],
);

// A coarse label only. Never expose a session id, IP address or raw user agent.
export const portalEvent = pgTable("portal_event", {
  requestId: text("request_id").primaryKey(),
  userId: owner(),
  device: text("device").notNull(),
});
