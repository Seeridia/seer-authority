export const basePath = (process.env.NEXT_PUBLIC_BASE_PATH ?? "").replace(/\/+$/, "");
if (!/^(?:\/[\w.-]+)*$/.test(basePath) || /\/\.{1,2}(?:\/|$)/.test(basePath)) {
  throw new Error("NEXT_PUBLIC_BASE_PATH must be empty or a path such as /seer-authority-oss");
}
