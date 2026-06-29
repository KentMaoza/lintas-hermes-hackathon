import type { Metadata } from 'next';
import type { ReactNode } from 'react';

// /masuk returns 200 to anyone but is a thin login surface with no search value — keep it out
// of the index. (The page itself is a client component, so the noindex lives on this layout.)
export const metadata: Metadata = {
  title: 'Sign in',
  robots: { index: false, follow: false },
};

export default function MasukLayout({ children }: { children: ReactNode }) {
  return children;
}
