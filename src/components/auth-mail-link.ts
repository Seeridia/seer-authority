export function mailProof(fragment: string) {
  return /^#token=([\w-]{43})$/.exec(fragment)?.[1] ?? null;
}

// A continuation is only available when inspect-email confirmed the original
// browser's request. A mail link by itself has no application destination.
export function mailContinuation(data: { flow?: unknown; appName?: unknown }) {
  if (
    typeof data.flow === "string" &&
    /^[\w-]{24}$/.test(data.flow) &&
    typeof data.appName === "string" &&
    data.appName.trim()
  )
    return { flow: data.flow, appName: data.appName };
}
