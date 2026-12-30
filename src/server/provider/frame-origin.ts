import { isPrivate } from "../admin/ingress";
import type { Settings } from "../authority";

export function frameOrigins(settings: Settings) {
  const publicUrl = URL.parse(settings.frameOrigin ?? "");
  const privateUrl = URL.parse(settings.privateFrameOrigin ?? "");
  function valid(url: URL | null, value?: string) {
    return (
      url?.protocol === "https:" &&
      url.origin === value &&
      !url.hostname.endsWith(".") &&
      !url.hostname.includes("*") &&
      ![settings.origin, settings.serviceOrigin, settings.adminOrigin].some(
        (other) => other && URL.parse(other)?.hostname === url.hostname,
      )
    );
  }
  // Host-only cookies span ports. Never reuse a private hostname on the public entry.
  return {
    frameOrigin:
      valid(publicUrl, settings.frameOrigin) && publicUrl?.hostname !== privateUrl?.hostname
        ? settings.frameOrigin
        : undefined,
    privateFrameOrigin:
      valid(privateUrl, settings.privateFrameOrigin) &&
      (settings.privateIngressKey?.length ?? 0) >= 32
        ? settings.privateFrameOrigin
        : undefined,
  };
}

export function requestFrameOrigin(settings: Settings, headers: Headers) {
  const host = headers.get("host");
  if (!host) return;
  const requested = `https://${host}`;
  const { frameOrigin, privateFrameOrigin } = frameOrigins(settings);
  if (requested === privateFrameOrigin)
    return isPrivate(settings, headers) ? privateFrameOrigin : undefined;
  return requested === frameOrigin ? frameOrigin : undefined;
}
