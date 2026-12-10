import { wechatHandler } from '../../../../../lib/wechat-auth.mjs';
import { getStore } from '../../../../../lib/store.mjs';
import { platformMaintenance } from '../../../../../lib/maintenance.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request, { params }: { params: Promise<{ operation: string }> }) {
  try {
    const { operation } = await params;
    if (operation !== 'verify-file' && (await platformMaintenance(req))) {
      return Response.json({ error: 'PLATFORM_MAINTENANCE' }, { status: 503 });
    }
    return await wechatHandler(req, getStore(), operation);
  } catch {
    return Response.json({ error: 'WECHAT_AUTH_UNAVAILABLE' }, { status: 503 });
  }
}
