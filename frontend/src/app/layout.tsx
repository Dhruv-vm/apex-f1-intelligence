import React from 'react';
import type { Metadata, Viewport } from 'next';
import './globals.css';
import { TopBar } from '../components/shell/TopBar';

export const metadata: Metadata = {
  title: 'APEX — Formula 1 Intelligence',
  description: 'Rigorous, research-driven Formula 1 intelligence platform',
};

export const viewport: Viewport = {
  themeColor: '#07080b',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <TopBar />
        {children}
      </body>
    </html>
  );
}
