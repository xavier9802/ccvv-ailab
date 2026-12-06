import { healthResponse } from '../../health.mjs';
export const dynamic = 'force-dynamic';
export function GET() { return healthResponse(); }
