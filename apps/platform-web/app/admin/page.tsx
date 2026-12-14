import type { Metadata } from 'next';
import Console from '../console';

export const metadata: Metadata = {
  title: '管理控制台 · OpenInfinite',
};

export default function Admin() {
  return <Console />;
}
