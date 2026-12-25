'use client';

import { track } from '@/lib/track';
import { usePathname } from 'next/navigation';
import { useEffect } from 'react';

const SESSION_KEY = 'pf_session_seen';

/** Campaign tag from ?src=. A malformed one is dropped, else the server would reject the whole view. */
function srcTag(): string | undefined {
  const tag = new URLSearchParams(window.location.search).get('src')?.trim().toLowerCase();
  return tag && /^[a-z0-9_-]{1,40}$/.test(tag) ? tag : undefined;
}

/** External referrer host on the first view of a browser session, else undefined. */
function firstViewRef(): string | undefined {
  try {
    if (window.sessionStorage.getItem(SESSION_KEY)) return undefined;
    window.sessionStorage.setItem(SESSION_KEY, '1');
    const host = document.referrer ? new URL(document.referrer).host : '';
    return host && host !== window.location.host ? host.slice(0, 100) : undefined;
  } catch {
    return undefined;
  }
}

export function PageViewTracker() {
  const pathname = usePathname();
  useEffect(() => {
    if (!pathname || pathname.startsWith('/admin')) return;
    track({ type: 'view', path: pathname.slice(0, 200), ref: firstViewRef(), src: srcTag() });
  }, [pathname]);
  return null;
}
