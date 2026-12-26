import { RegistryToken } from './types';

const REGISTRY_TIMEOUT_MS = 30000;

interface CachedToken {
  token: string;
  expiresAt: number;
}

interface WWWAuthenticate {
  realm: string;
  service?: string;
  scope?: string;
}

const tokenCache = new Map<string, CachedToken>();

// Parse www-authenticate header to extract auth parameters
// Example: Bearer realm="https://ghcr.io/token",service="ghcr.io",scope="repository:linuxserver/nginx:pull"
export function parseWWWAuthenticate(header: string): WWWAuthenticate | null {
  const schemeMatch = header.match(/^Bearer\s+(.+)$/i);
  if (!schemeMatch) return null;

  const params = new Map<string, string>();
  const paramPattern = /([a-zA-Z][a-zA-Z0-9_-]*)\s*=\s*"([^"]*)"/g;

  for (const match of schemeMatch[1].matchAll(paramPattern)) {
    params.set(match[1].toLowerCase(), match[2]);
  }

  const realm = params.get('realm');
  if (!realm) return null;

  return {
    realm,
    service: params.get('service'),
    scope: params.get('scope'),
  };
}

const accept = [
  'application/vnd.oci.image.index.v1+json',
  'application/vnd.docker.distribution.manifest.list.v2+json',
  'application/vnd.oci.image.manifest.v1+json',
  'application/vnd.docker.distribution.manifest.v2+json',
].join(', ');

async function getRegistryToken(probeRes: Response, cacheKey: string): Promise<string> {
  const wwwAuth = probeRes.headers.get('www-authenticate');
  if (!wwwAuth) {
    throw new Error('No www-authenticate header in 401 response');
  }

  const authParams = parseWWWAuthenticate(wwwAuth);
  if (!authParams) {
    throw new Error('Failed to parse www-authenticate header');
  }

  const tokenUrl = new URL(authParams.realm);
  if (authParams.service) {
    tokenUrl.searchParams.set('service', authParams.service);
  }
  if (authParams.scope) {
    tokenUrl.searchParams.set('scope', authParams.scope);
  }

  const tokenRes = await fetch(tokenUrl.toString(), {
    signal: AbortSignal.timeout(REGISTRY_TIMEOUT_MS),
  });
  if (!tokenRes.ok) {
    throw new Error(`Token fetch failed: ${tokenRes.status}`);
  }

  const parsedToken = RegistryToken.safeParse(await tokenRes.json());
  if (!parsedToken.success) {
    throw new Error('Invalid token response');
  }

  const tokenData = parsedToken.data;
  const token = tokenData.token || tokenData.access_token;

  if (!token) {
    throw new Error('No token in response');
  }

  tokenCache.set(cacheKey, {
    token,
    expiresAt: Date.now() + tokenData.expires_in * 1000,
  });

  return token;
}

export async function getRegistryDigest(
  registryUrl: string,
  image: string,
  tag: string,
): Promise<string> {
  const cacheKey = `${registryUrl}:${image}:${tag}`;
  const cached = tokenCache.get(cacheKey);
  const url = `${registryUrl}/v2/${image}/manifests/${tag}`;
  const head = (token?: string) =>
    fetch(url, {
      method: 'HEAD',
      signal: AbortSignal.timeout(REGISTRY_TIMEOUT_MS),
      headers: token ? { Accept: accept, Authorization: `Bearer ${token}` } : { Accept: accept },
    });

  const token = cached && cached.expiresAt > Date.now() ? cached.token : undefined;
  let manifestRes = await head(token);
  if (manifestRes.status === 401) {
    tokenCache.delete(cacheKey);
    const bearer = await getRegistryToken(manifestRes, cacheKey);
    manifestRes = await head(bearer);
    if (manifestRes.status === 401) tokenCache.delete(cacheKey);
  }
  if (!manifestRes.ok) {
    throw new Error(`Registry API error: ${manifestRes.status}`);
  }

  const digest = manifestRes.headers.get('Docker-Content-Digest');
  if (!digest) {
    throw new Error('No Docker-Content-Digest header in response');
  }

  return digest;
}

export async function getDockerHubDigest(image: string, tag: string): Promise<string> {
  const fullImage = image.includes('/') ? image : `library/${image}`;
  return getRegistryDigest('https://registry-1.docker.io', fullImage, tag);
}
