import { platformMaintenance } from '../../../lib/maintenance.mjs';
import { remoteMcpHandler } from '../../../lib/remote-mcp.mjs';
import { getStore } from '../../../lib/store.mjs';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

async function serve(req: Request) {
  try {
    if (req.method !== 'OPTIONS' && (await platformMaintenance(req))) {
      return Response.json(
        { error: 'PLATFORM_MAINTENANCE' },
        { status: 503, headers: { 'Cache-Control': 'no-store' } }
      );
    }
    return await remoteMcpHandler(req, getStore());
  } catch {
    return Response.json(
      { error: 'STORAGE_NOT_CONFIGURED' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}

export const GET = serve;
export const POST = serve;
export const DELETE = serve;
export const OPTIONS = serve;
