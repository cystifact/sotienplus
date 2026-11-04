import { describe, it, expect } from 'vitest';
import { shouldClearCacheOnUserChange } from '../query-cache-utils';

describe('shouldClearCacheOnUserChange', () => {
  it('does NOT clear on first auth resolution (undefined → uid): it would cancel in-flight queries', () => {
    expect(shouldClearCacheOnUserChange(undefined, 'u1')).toBe(false);
  });

  it('clears on logout (uid → undefined)', () => {
    expect(shouldClearCacheOnUserChange('u1', undefined)).toBe(true);
  });

  it('clears when switching to another user', () => {
    expect(shouldClearCacheOnUserChange('u1', 'u2')).toBe(true);
  });

  it('does nothing when the user is unchanged', () => {
    expect(shouldClearCacheOnUserChange('u1', 'u1')).toBe(false);
    expect(shouldClearCacheOnUserChange(undefined, undefined)).toBe(false);
  });
});
