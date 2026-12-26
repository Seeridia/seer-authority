// Validate the original bytes. URL parsers may otherwise trim whitespace,
// normalize an explicit :443 or resolve dot segments before comparison.
export function exactCallback(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    value.length <= 512 &&
    url.protocol === "https:" &&
    value === url.origin + url.pathname &&
    !url.hostname.endsWith(".") &&
    !value.includes("%") &&
    !value.includes("*") &&
    !url.pathname.includes("//")
  );
}
export const appKey = /^[a-z][a-z0-9-]{0,62}$/;
