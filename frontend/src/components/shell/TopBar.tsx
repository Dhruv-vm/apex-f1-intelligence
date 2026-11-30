'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { apexApi } from '../../lib/api-client';
import { HealthResponse } from '../../types/api';

const NAV = [
  { href: '/', label: 'Overview' },
  { href: '/replay', label: 'Race Replay' },
  { href: '/simulation', label: 'Strategy Simulator' },
];

export function TopBar() {
  const pathname = usePathname();
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    let alive = true;
    apexApi
      .getHealth()
      .then((h) => alive && setHealth(h))
      .catch(() => alive && setHealth(null))
      .finally(() => alive && setChecked(true));
    return () => {
      alive = false;
    };
  }, []);

  return (
    <header className="topbar">
      <Link href="/" className="brand" aria-label="APEX home">
        <span className="brand-mark">
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden>
            <path d="M6 1 11 11H8.6L6 5.6 3.4 11H1z" fill="#fff" />
          </svg>
        </span>
        <span>APEX</span>
        <span className="brand-sub">F1 INTELLIGENCE</span>
      </Link>

      <nav className="nav">
        {NAV.map((item) => {
          const active = item.href === '/' ? pathname === '/' : pathname?.startsWith(item.href);
          return (
            <Link key={item.href} href={item.href} className={active ? 'active' : undefined}>
              {item.label}
            </Link>
          );
        })}
      </nav>

      <div className="topbar-right">
        <span className="status" title={health ? `${health.environment} · ${health.database}` : undefined}>
          <span className={`dot ${!checked ? '' : health ? 'ok' : 'bad'}`} />
          {!checked ? 'Connecting…' : health ? `API v${health.version}` : 'Backend offline'}
        </span>
      </div>
    </header>
  );
}
