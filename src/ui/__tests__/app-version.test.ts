import { installedReleaseFor, isNewerVersion, parseVersion } from '../app-version';

describe('parseVersion', () => {
  it('reads tags with or without v', () => {
    expect(parseVersion('v1.6.0')).toEqual([1, 6, 0]);
    expect(parseVersion('1.7')).toEqual([1, 7, 0]);
    expect(parseVersion('2.0.1-beta')).toEqual([2, 0, 1]);
  });

  it('returns null for nonsense', () => {
    expect(parseVersion('latest')).toBeNull();
    expect(parseVersion('')).toBeNull();
    expect(parseVersion(null)).toBeNull();
  });
});

describe('installedReleaseFor', () => {
  it('treats the old 1.0.0 runtime as v1.6.0', () => {
    expect(installedReleaseFor('1.0.0')).toBe('1.6.0');
  });

  it('passes newer runtimes through', () => {
    expect(installedReleaseFor('1.7.0')).toBe('1.7.0');
    expect(installedReleaseFor(null)).toBeNull();
  });
});

describe('isNewerVersion', () => {
  it('compares each part as a number', () => {
    expect(isNewerVersion('v1.10.0', '1.9.0')).toBe(true);
    expect(isNewerVersion('v1.7.0', '1.6.0')).toBe(true);
    expect(isNewerVersion('v2.0.0', '1.99.99')).toBe(true);
  });

  it('is false for the same or an older release', () => {
    expect(isNewerVersion('v1.6.0', '1.6.0')).toBe(false);
    expect(isNewerVersion('v1.5.0', '1.6.0')).toBe(false);
  });

  it('does not prompt the current v1.6.0 installs', () => {
    expect(isNewerVersion('v1.6.0', installedReleaseFor('1.0.0'))).toBe(false);
    expect(isNewerVersion('v1.7.0', installedReleaseFor('1.0.0'))).toBe(true);
  });

  it('stays quiet when either side is unreadable', () => {
    expect(isNewerVersion('nightly', '1.6.0')).toBe(false);
    expect(isNewerVersion('v1.7.0', null)).toBe(false);
  });
});
