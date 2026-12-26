import { afterEach, describe, it, expect, vi } from 'vitest';
import { getDockerHubDigest, getRegistryDigest, parseWWWAuthenticate } from './registry';
import { RegistryToken } from './types';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('parseWWWAuthenticate', () => {
  it('parses full www-authenticate header', () => {
    const header =
      'Bearer realm="https://ghcr.io/token",service="ghcr.io",scope="repository:user/repo:pull"';
    expect(parseWWWAuthenticate(header)).toEqual({
      realm: 'https://ghcr.io/token',
      service: 'ghcr.io',
      scope: 'repository:user/repo:pull',
    });
  });

  it('parses header with only realm', () => {
    const header = 'Bearer realm="https://auth.docker.io/token"';
    expect(parseWWWAuthenticate(header)).toEqual({
      realm: 'https://auth.docker.io/token',
    });
  });

  it('parses header with realm and service', () => {
    const header = 'Bearer realm="https://auth.docker.io/token",service="registry.docker.io"';
    expect(parseWWWAuthenticate(header)).toEqual({
      realm: 'https://auth.docker.io/token',
      service: 'registry.docker.io',
    });
  });

  it('parses header with realm and scope', () => {
    const header =
      'Bearer realm="https://auth.docker.io/token",scope="repository:library/nginx:pull"';
    expect(parseWWWAuthenticate(header)).toEqual({
      realm: 'https://auth.docker.io/token',
      scope: 'repository:library/nginx:pull',
    });
  });

  it('parses header with spaces after commas', () => {
    const header =
      'Bearer realm="https://ghcr.io/token", service="ghcr.io", scope="repository:user/repo:pull"';
    expect(parseWWWAuthenticate(header)).toEqual({
      realm: 'https://ghcr.io/token',
      service: 'ghcr.io',
      scope: 'repository:user/repo:pull',
    });
  });

  it('parses only the supported fields when extra params are present', () => {
    const header =
      'Bearer realm="https://auth.docker.io/token",service="registry.docker.io",scope="repository:library/nginx:pull",error="insufficient_scope"';
    expect(parseWWWAuthenticate(header)).toEqual({
      realm: 'https://auth.docker.io/token',
      service: 'registry.docker.io',
      scope: 'repository:library/nginx:pull',
    });
  });

  it('parses header when parameters use a different order', () => {
    const header =
      'Bearer realm="https://auth.docker.io/token",scope="repository:library/nginx:pull",service="registry.docker.io"';
    expect(parseWWWAuthenticate(header)).toEqual({
      realm: 'https://auth.docker.io/token',
      service: 'registry.docker.io',
      scope: 'repository:library/nginx:pull',
    });
  });

  it('parses header when spaces surround equals signs', () => {
    const header =
      'Bearer realm = "https://auth.docker.io/token",service = "registry.docker.io",scope = "repository:library/nginx:pull"';
    expect(parseWWWAuthenticate(header)).toEqual({
      realm: 'https://auth.docker.io/token',
      service: 'registry.docker.io',
      scope: 'repository:library/nginx:pull',
    });
  });

  it('parses lowercase bearer scheme', () => {
    const header =
      'bearer realm="https://ghcr.io/token",service="ghcr.io",scope="repository:user/repo:pull"';
    expect(parseWWWAuthenticate(header)).toEqual({
      realm: 'https://ghcr.io/token',
      service: 'ghcr.io',
      scope: 'repository:user/repo:pull',
    });
  });

  it('returns null for non-Bearer header', () => {
    expect(parseWWWAuthenticate('Basic realm="test"')).toBeNull();
  });

  it('returns null for malformed header', () => {
    expect(parseWWWAuthenticate('Bearer invalid')).toBeNull();
  });
});

describe('getRegistryDigest', () => {
  it('requests the manifest for the supplied tag', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(null, {
        status: 200,
        headers: { 'Docker-Content-Digest': 'sha256:remote-17' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(getRegistryDigest('https://registry.example.com', 'team/app', '17')).resolves.toBe(
      'sha256:remote-17',
    );

    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      'https://registry.example.com/v2/team/app/manifests/17',
      expect.objectContaining({ method: 'HEAD' }),
    );
  });

  const challenge = new Response(null, {
    status: 401,
    headers: { 'www-authenticate': 'Bearer realm="https://auth.example.com/token"' },
  });
  const manifest = new Response(null, { headers: { 'Docker-Content-Digest': 'sha256:remote' } });

  it('uses the bearer token after an authentication challenge', async () => {
    const registry = 'https://registry.example.com';
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(challenge)
      .mockResolvedValueOnce(Response.json({ token: 'test' }))
      .mockResolvedValueOnce(manifest);
    vi.stubGlobal('fetch', fetchMock);

    await expect(getRegistryDigest(registry, 'team/app', 'latest')).resolves.toBe('sha256:remote');
    expect(fetchMock.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
    expect(fetchMock.mock.calls[1][1].signal).toBeInstanceOf(AbortSignal);
    expect(fetchMock).toHaveBeenLastCalledWith(`${registry}/v2/team/app/manifests/latest`, {
      method: 'HEAD',
      signal: expect.any(AbortSignal),
      headers: expect.objectContaining({ Authorization: 'Bearer test' }),
    });
  });

  async function setupCachedToken(tag: string) {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(challenge)
      .mockResolvedValueOnce(Response.json({ token: 'old' }))
      .mockResolvedValueOnce(manifest);
    vi.stubGlobal('fetch', fetchMock);
    await getRegistryDigest('https://registry.example.com', 'team/app', tag);
    return fetchMock.mockClear();
  }

  it('refreshes a rejected cached token', async () => {
    const fetchMock = await setupCachedToken('refresh');
    fetchMock
      .mockResolvedValueOnce(challenge)
      .mockResolvedValueOnce(Response.json({ token: 'new' }))
      .mockResolvedValueOnce(manifest);

    const digest = await getRegistryDigest('https://registry.example.com', 'team/app', 'refresh');
    expect(digest).toBe('sha256:remote');
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer old');
    expect(fetchMock.mock.calls[2][1].headers.Authorization).toBe('Bearer new');
  });

  it('stops when the fresh token is also rejected', async () => {
    const fetchMock = await setupCachedToken('rejected');
    fetchMock
      .mockResolvedValueOnce(challenge)
      .mockResolvedValueOnce(Response.json({ token: 'new' }))
      .mockResolvedValueOnce(challenge);

    await expect(
      getRegistryDigest('https://registry.example.com', 'team/app', 'rejected'),
    ).rejects.toThrow('Registry API error: 401');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe('getDockerHubDigest', () => {
  it('uses Docker Hub library namespace and supplied tag', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(null, {
        status: 200,
        headers: { 'Docker-Content-Digest': 'sha256:postgres-17' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(getDockerHubDigest('postgres', '17')).resolves.toBe('sha256:postgres-17');

    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      'https://registry-1.docker.io/v2/library/postgres/manifests/17',
      expect.any(Object),
    );
  });
});

describe('RegistryToken', () => {
  it('uses the supplied token lifetime or defaults to 60 seconds', () => {
    expect(RegistryToken.parse({ token: 'test', expires_in: 300 }).expires_in).toBe(300);
    expect(RegistryToken.parse({ token: 'test' }).expires_in).toBe(60);
  });
});
