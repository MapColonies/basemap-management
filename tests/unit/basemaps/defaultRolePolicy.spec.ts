import { describe, it, expect } from 'vitest';
import { applyDefaultRoles } from '@src/basemaps/models/defaultRolePolicy';
import type { PersistedBasemap } from '@src/basemaps/models/types';

const findCurrentOwner = (basemaps: readonly PersistedBasemap[]): PersistedBasemap | undefined => basemaps.find((basemap) => basemap.isCurrent);
const findPreviewOwner = (basemaps: readonly PersistedBasemap[]): PersistedBasemap | undefined => basemaps.find((basemap) => basemap.isForPreview);

function makeBasemap(overrides: Partial<PersistedBasemap> & Pick<PersistedBasemap, 'id'>): PersistedBasemap {
  return {
    name: overrides.id,
    thumbnail: { url: `https://example.com/${overrides.id}.png` },
    isCurrent: false,
    isForPreview: false,
    layers: [],
    ...overrides,
  };
}

describe('defaultRolePolicy', () => {
  describe('#applyDefaultRoles', () => {
    it('should set isCurrent on the target and clear it from the previous owner', () => {
      const basemaps = [makeBasemap({ id: 'a', isCurrent: true }), makeBasemap({ id: 'b' })];

      const next = applyDefaultRoles(basemaps, 'b', { isCurrent: true });

      expect(findCurrentOwner(next)?.id).toBe('b');
      expect(next.find((basemap) => basemap.id === 'a')?.isCurrent).toBe(false);
    });

    it('should set isForPreview on the target and clear it from the previous owner, independently of isCurrent', () => {
      const basemaps = [makeBasemap({ id: 'a', isCurrent: true, isForPreview: true }), makeBasemap({ id: 'b' })];

      const next = applyDefaultRoles(basemaps, 'b', { isForPreview: true });

      expect(findPreviewOwner(next)?.id).toBe('b');
      // isCurrent is untouched - the roles are independent.
      expect(findCurrentOwner(next)?.id).toBe('a');
      expect(next.find((basemap) => basemap.id === 'a')?.isForPreview).toBe(false);
    });

    it('should allow the same basemap to own both roles at once', () => {
      const basemaps = [makeBasemap({ id: 'a' })];

      const next = applyDefaultRoles(basemaps, 'a', { isCurrent: true, isForPreview: true });

      expect(next[0]).toMatchObject({ isCurrent: true, isForPreview: true });
    });

    it('should only affect the target, never other basemaps, when a role is released (false)', () => {
      const basemaps = [makeBasemap({ id: 'a', isCurrent: true }), makeBasemap({ id: 'b' })];

      const next = applyDefaultRoles(basemaps, 'a', { isCurrent: false });

      expect(findCurrentOwner(next)).toBeUndefined();
    });

    it('should leave both roles unowned when neither is requested - zero owners is valid', () => {
      const basemaps = [makeBasemap({ id: 'a' }), makeBasemap({ id: 'b' })];

      const next = applyDefaultRoles(basemaps, 'a', {});

      expect(findCurrentOwner(next)).toBeUndefined();
      expect(findPreviewOwner(next)).toBeUndefined();
    });
  });
});
