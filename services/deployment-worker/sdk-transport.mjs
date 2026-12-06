// Official Tencent Cloud SDK transport for tcbr v2022-02-17.
// Credentials are injected at runtime from the environment; never logged.

export const TCBR_SDK_VERSION = '4.1.353';

export async function defaultTcbrClientFactory() {
  const mod = await import('tencentcloud-sdk-nodejs-tcbr');
  const tcbr = mod.tcbr ?? mod.default?.tcbr ?? null;
  const Client = tcbr?.v20220217?.Client ?? mod.default?.tcbr?.v20220217?.Client;
  if (typeof Client !== 'function') throw new Error('TCBR_SDK_CLIENT_UNAVAILABLE');
  return Client;
}

/**
 * Adapt the official SDK client to the CloudBaseDeploymentProvider transport
 * signature: (action, params, { signal }) => Promise<{ Response: ... }>.
 */
export async function createTcbrSdkTransport({
  credentials,
  region,
  clientFactory = defaultTcbrClientFactory,
} = {}) {
  if (!credentials || typeof credentials.secretId !== 'string' || typeof credentials.secretKey !== 'string') {
    throw new Error('CREDENTIALS_REQUIRED');
  }
  if (typeof region !== 'string' || region.length < 3) throw new Error('REGION_REQUIRED');
  const Client = await clientFactory();
  if (typeof Client !== 'function') throw new Error('TCBR_SDK_CLIENT_UNAVAILABLE');

  const client = new Client({
    credential: {
      secretId: credentials.secretId,
      secretKey: credentials.secretKey,
      ...(typeof credentials.token === 'string' && credentials.token ? { token: credentials.token } : {}),
    },
    region,
  });

  return async function sdkTransport(action, params, opts = {}) {
    if (typeof client[action] !== 'function') throw new Error(`UNSUPPORTED_ACTION:${action}`);
    if (opts?.signal?.aborted) {
      const err = new Error('TIMEOUT');
      err.code = 'TIMEOUT';
      throw err;
    }
    const response = await client[action](params);
    return response && Object.prototype.hasOwnProperty.call(response, 'Response')
      ? response
      : { Response: response };
  };
}
