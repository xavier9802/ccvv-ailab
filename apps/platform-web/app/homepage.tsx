'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { AppCenterSection } from '../components/homepage/AppCenterSection';
import { ArchitectureSection } from '../components/homepage/ArchitectureSection';
import { CapabilitiesSection } from '../components/homepage/CapabilitiesSection';
import { CommandPalette } from '../components/homepage/CommandPalette';
import { DeveloperWorkflowSection } from '../components/homepage/DeveloperWorkflowSection';
import { HeroControlPlane } from '../components/homepage/HeroControlPlane';
import { HomeFooter } from '../components/homepage/HomeFooter';
import { HomeHeader } from '../components/homepage/HomeHeader';
import type { AppCategory, PublicApp } from '../components/homepage/types';
import { readPublicDirectory } from '../lib/public-directory.mjs';
import { PLATFORM_VERSION as CONTRACT_VERSION } from '../../../packages/contracts/version.mjs';

interface PlatformApiResponse {
  user?: unknown;
  apps?: unknown;
  publicApps?: unknown;
}

const PLATFORM_VERSION = `V${CONTRACT_VERSION}`;
const ADMIN_HREF = '/admin';

export default function Homepage() {
  const [apps, setApps] = useState<PublicApp[]>([]);
  const [loaded, setLoaded] = useState<boolean>(false);
  const [error, setError] = useState<string>('');
  const [signedIn, setSignedIn] = useState<boolean>(false);
  const [query, setQuery] = useState<string>('');
  const [category, setCategory] = useState<AppCategory>('全部');
  const [cmdOpen, setCmdOpen] = useState<boolean>(false);
  const [domainLabel, setDomainLabel] = useState<string>('同域统一入口');

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const load = useCallback(async (externalSignal?: AbortSignal) => {
    if (!externalSignal) {
      abortControllerRef.current?.abort();
    }
    const controller = externalSignal ? null : new AbortController();
    if (controller) {
      abortControllerRef.current = controller;
    }
    const signal = externalSignal ?? controller?.signal;

    setError('');
    setLoaded(false);
    try {
      const res = await fetch('/api/platform', { cache: 'no-store', signal });
      if (!res.ok) throw new Error('catalog');
      const data = (await res.json()) as PlatformApiResponse;
      const directory = readPublicDirectory(data) as PublicApp[];
      setApps(directory);
      setSignedIn(Boolean(data.user));
      setLoaded(true);
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') {
        return;
      }
      setApps([]);
      setError('应用目录暂时无法加载，请稍后重试。');
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => {
      controller.abort();
      abortControllerRef.current?.abort();
    };
  }, [load]);

  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.host) {
      setDomainLabel(window.location.host);
    }
  }, []);

  useEffect(() => {
    function handleGlobalKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setCmdOpen((prev) => !prev);
      } else if (event.key === 'Escape') {
        setCmdOpen(false);
      }
    }

    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, []);

  return (
    <div className="ailab-home" id="top">
      <a className="skip-link" href="#main-content">
        跳到主要内容
      </a>

      <HomeHeader
        version={PLATFORM_VERSION}
        adminHref={ADMIN_HREF}
        signedIn={signedIn}
        onOpenCommandPalette={() => setCmdOpen(true)}
      />

      <main id="main-content">
        <HeroControlPlane
          apps={apps}
          loaded={loaded}
          error={error}
          version={PLATFORM_VERSION}
          adminHref={ADMIN_HREF}
          domainLabel={domainLabel}
        />

        <AppCenterSection
          apps={apps}
          loaded={loaded}
          error={error}
          query={query}
          category={category}
          onQueryChange={setQuery}
          onCategoryChange={setCategory}
          onRetry={() => void load()}
          adminHref={ADMIN_HREF}
          searchInputRef={searchInputRef}
        />

        <CapabilitiesSection />

        <DeveloperWorkflowSection />

        <ArchitectureSection apps={apps} domainLabel={domainLabel} />
      </main>

      <HomeFooter version={PLATFORM_VERSION} adminHref={ADMIN_HREF} />

      <CommandPalette
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        apps={apps}
        signedIn={signedIn}
        adminHref={ADMIN_HREF}
        onFocusAppSearch={() => searchInputRef.current?.focus()}
      />
    </div>
  );
}
