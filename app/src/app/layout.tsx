import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { Inter, Lora, Space_Mono } from 'next/font/google';
import './globals.css';
import { ServiceWorkerRegister } from './sw-register';
import { PostHogInit } from './posthog';
import { SITE_URL } from '@/lib/site';

// LintasJalur design system fonts → the shared --disp / --body / --mono variables.
// Inter (display/UI), Lora (body, serif), Space Mono (mono accents).
const disp = Inter({ subsets: ['latin'], weight: ['300', '400', '500', '600', '700', '800'], variable: '--disp', display: 'swap' });
const body = Lora({ subsets: ['latin'], weight: ['400', '500', '600', '700'], style: ['normal', 'italic'], variable: '--body', display: 'swap' });
const mono = Space_Mono({ subsets: ['latin'], weight: ['400', '700'], variable: '--mono', display: 'swap' });

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: 'Lintas · Heavy freight carrier sourcing',
    template: '%s · Lintas',
  },
  description:
    'Lintas matches heavy cargo owners with the right heavy freight carriers: ship heavy equipment, source lowbed to tronton trucks, and get clear upfront pricing with a 50% deposit and balance after delivery.',
  applicationName: 'Lintas',
  authors: [{ name: 'Lintas' }],
  manifest: '/manifest.webmanifest',
  icons: { icon: '/icon.svg', apple: '/icon.svg' },
  openGraph: {
    type: 'website',
    siteName: 'Lintas',
    locale: 'en_ID',
    url: SITE_URL,
    title: 'Lintas · Heavy freight carrier sourcing',
    description:
      'Match heavy cargo with capable fleet. Clear upfront pricing, 50% deposit, balance after delivery, and tracked position through the trip.',
    images: [{ url: '/hero.jpeg', width: 2752, height: 1536, alt: 'Heavy freight truck on a Kalimantan land route' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Lintas · Heavy freight carrier sourcing',
    description:
      'Match heavy cargo with capable fleet. Clear upfront pricing, 50% deposit, balance after delivery.',
    images: ['/hero.jpeg'],
  },
};

export const viewport: Viewport = {
  themeColor: '#F5F3EF',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-scroll-behavior="smooth" className={`${disp.variable} ${body.variable} ${mono.variable}`}>
      <body>
        {children}
        <ServiceWorkerRegister />
        <PostHogInit />
      </body>
    </html>
  );
}
