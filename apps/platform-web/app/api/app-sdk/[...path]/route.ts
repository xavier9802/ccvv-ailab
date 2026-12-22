import { appSdkHandler } from '../../../../lib/app-sdk.mjs';
import { getStore } from '../../../../lib/store.mjs';
import { platformMaintenance } from '../../../../lib/maintenance.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function serve(req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  try {
    if (await platformMaintenance(req)) {
      return Response.json(
        { error: 'PLATFORM_MAINTENANCE' },
        { status: 503, headers: { 'Cache-Control': 'no-store' } }
      );
    }
    const { path } = await params;
    return await appSdkHandler(req, getStore(), path);
  } catch {
    return Response.json(
      { error: 'APP_SDK_UNAVAILABLE' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}

export const GET = serve;
export const POST = serve;
export const PUT = serve;
export const DELETE = serve;
