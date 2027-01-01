export type ActivitySummary = Record<"login" | "applications" | "account" | "logout", number>;

export const logoutActions = [
  "application.logout",
  "session.revoke-self",
  "session.revoke-others",
  "session.revoke-all",
  "signout",
  "consent.withdraw",
] as const;

// Opaque receipt references never identify sessions, delivery jobs or grants.
export type LogoutNotice = {
  ref: string;
  action: (typeof logoutActions)[number];
  at: string;
  name: string;
  host: string | null;
  state: "pending" | "failed" | "acknowledged";
};
