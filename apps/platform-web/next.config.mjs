import { fileURLToPath } from 'node:url';
export default {
  output: 'standalone',
  outputFileTracingRoot: fileURLToPath(new URL('../..', import.meta.url)),
  poweredByHeader: false,
  serverExternalPackages: ['postgres'],
  async redirects() {
    return [
      {
        source: '/apps',
        destination: '/applications',
        permanent: false,
      },
    ];
  },
  async rewrites() {
    return [
      {
        source: '/:file(MP_verify_[A-Za-z0-9]{4,64}\\.txt)',
        destination: '/api/identity/wechat/verify-file?name=:file',
      },
    ];
  },
  async headers(){return [{source:'/:path*',headers:[{key:'X-Content-Type-Options',value:'nosniff'},{key:'X-Frame-Options',value:'DENY'},{key:'Referrer-Policy',value:'strict-origin-when-cross-origin'}]}]}
};
