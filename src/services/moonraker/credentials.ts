/**
 * Resolves the access token for one printer, or `null`, synchronously, where
 * nobody is logged in to it.
 */
export type MoonrakerAccessTokenProvider = (
  websocketEndpoint: string,
) => Promise<string | null> | null

let provider: MoonrakerAccessTokenProvider | null = null

/**
 * Registers where file requests get their credentials. One registration rather
 * than an argument on every upload and download, because a call site that forgot
 * the argument would work on every printer except one that requires a login.
 */
export function provideMoonrakerAccessToken(next: MoonrakerAccessTokenProvider): () => void {
  provider = next
  return () => {
    if (provider === next) provider = null
  }
}

export function moonrakerAccessToken(websocketEndpoint: string): Promise<string | null> | null {
  return provider?.(websocketEndpoint) ?? null
}

/**
 * `X-Access-Token` rather than `Authorization`, which belongs to the proxy on a
 * printer published behind HTTP basic authentication.
 */
export function moonrakerAccessHeaders(token: string | null): Record<string, string> {
  return token ? { 'X-Access-Token': token } : {}
}

/** Moonraker serves these two without authentication, matched on the extension. */
const publicImagePattern = /\.(png|jpg)$/i

/**
 * A file URL for an element that cannot send a header, such as `<video>`. A
 * single-use token does not work there: playback makes a request per range.
 */
export function moonrakerMediaUrlNeedsToken(fileUrl: string): boolean {
  return !publicImagePattern.test(new URL(fileUrl).pathname)
}

export function withMoonrakerToken(
  fileUrl: string,
  name: 'access_token' | 'token',
  token: string,
): string {
  const url = new URL(fileUrl)
  url.searchParams.set(name, token)
  return url.toString()
}
