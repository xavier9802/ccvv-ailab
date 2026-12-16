import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import Console, { type ConsoleInitialData } from '../console';
import { readPlatformSnapshot } from '../../lib/http.mjs';
import { getStore } from '../../lib/store.mjs';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const metadata: Metadata = {
  title: '管理控制台 · OpenInfinite',
};

export default async function Admin() {
  const token = (await cookies()).get('np_session')?.value ?? '';
  let initialData: ConsoleInitialData | null = null;
  let initialError = '';
  try {
    const store = getStore();
    initialData = (await readPlatformSnapshot(token, store, process.env)) as ConsoleInitialData;
  } catch (e) {
    const err = e as { status?: number; message?: string };
    if (err?.message === 'STORAGE_NOT_CONFIGURED' || err?.message === 'CLOUDBASE_STORAGE_DISABLED_IN_SELFHOST') {
      initialError = 'STORAGE_NOT_CONFIGURED';
    } else if (err?.status && err?.message) {
      initialError = err.message;
    } else {
      initialError = 'SERVICE_UNAVAILABLE';
    }
  }
  return <Console initialData={initialData} initialError={initialError} />;
}
