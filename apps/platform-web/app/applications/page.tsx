import type { Metadata } from 'next';
import AppsDirectory from '../../components/openinfinite/AppsDirectory';

export const metadata: Metadata = {
  title: '应用中心 · OpenInfinite',
  description: 'OpenInfinite 应用中心：一个入口，连接当前实例已发布的应用与业务系统。',
};

export default function ApplicationsPage() {
  return <AppsDirectory />;
}
