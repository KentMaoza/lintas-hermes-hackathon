import { describe, it, expect } from 'vitest';
import { safeHeaderLookup, type HeaderUser } from './header-user';

// The header identity is non-essential chrome. A transient DB error while resolving it on a
// PUBLIC page (landing / privacy / terms / panduan) must degrade to the logged-out header, NOT
// crash the page into its error boundary. safeHeaderLookup is the seam that guarantees that.
describe('safeHeaderLookup', () => {
  it('returns the resolved identity when the lookup succeeds', async () => {
    const user: HeaderUser = { name: 'Budi', company: 'CV Sumber Armada Kaltim', home: 'carrier' };
    expect(await safeHeaderLookup(async () => user)).toEqual(user);
  });

  it('passes a logged-out (null) result through unchanged — null is not an error', async () => {
    expect(await safeHeaderLookup(async () => null)).toBeNull();
  });

  it('degrades to the logged-out header (null) when the DB read throws', async () => {
    const dbDown = async (): Promise<HeaderUser | null> => {
      throw new Error("Can't reach database server"); // mirrors PrismaClientKnownRequestError
    };
    expect(await safeHeaderLookup(dbDown)).toBeNull();
  });
});
