import { describe, expect, it } from 'vitest';
import config, { appLinkFilters, associatedDomains } from '../app.config';
import { seaznHosts } from '../src/services/seaznHosts';

const filterFor = (host: string) => [
  {
    action: 'VIEW',
    autoVerify: true,
    category: ['BROWSABLE', 'DEFAULT'],
    data: [{ scheme: 'https', host, pathPrefix: '/app/' }],
  },
];

describe('appLinkFilters', () => {
  it('declares /app/ on seaznsports.com in production', () => {
    expect(appLinkFilters('production')).toEqual(filterFor('seaznsports.com'));
  });

  it.each([undefined, 'staging', '', 'Production'])(
    'declares stg.seaznsports.com for %s',
    (env) => {
      expect(appLinkFilters(env)).toEqual(filterFor('stg.seaznsports.com'));
    },
  );

  it.each(['production', 'staging', undefined])(
    'uses exactly the hosts seaznHosts lists (%s)',
    (env) => {
      const hosts = appLinkFilters(env).flatMap((f) => f.data.map((d) => d.host));
      expect(hosts).toEqual([...seaznHosts(env)]);
    },
  );
});

describe('associatedDomains', () => {
  it('names seaznsports.com in production', () => {
    expect(associatedDomains('production')).toEqual(['applinks:seaznsports.com']);
  });

  it.each([undefined, 'staging', '', 'Production'])('names stg.seaznsports.com for %s', (env) => {
    expect(associatedDomains(env)).toEqual(['applinks:stg.seaznsports.com']);
  });
});

describe('resolved config', () => {
  const resolve = (env: Record<string, string | undefined>) => {
    const saved = { ...process.env };
    for (const [k, v] of Object.entries(env)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    try {
      return config({
        config: {
          name: 'Seazn Sports',
          slug: 'capture',
          ios: {
            bundleIdentifier: 'com.seazn.capture',
            supportsTablet: false,
            infoPlist: { UIRequiresFullScreen: true },
          },
        },
        projectRoot: process.cwd(),
        staticConfigPath: null,
        packageJsonPath: null,
      });
    } finally {
      process.env = saved;
    }
  };

  it('carries the production filter on a production build', () => {
    const c = resolve({ APP_VARIANT: 'production', EXPO_PUBLIC_SEAZN_ENV: 'production' });
    expect(c.android?.intentFilters).toEqual(filterFor('seaznsports.com'));
  });

  it('carries the staging filter with neither variable', () => {
    const c = resolve({ APP_VARIANT: undefined, EXPO_PUBLIC_SEAZN_ENV: undefined });
    expect(c.android?.intentFilters).toEqual(filterFor('stg.seaznsports.com'));
  });

  it('links iOS to the production host on a production build, and keeps its identity', () => {
    const c = resolve({ APP_VARIANT: 'production', EXPO_PUBLIC_SEAZN_ENV: 'production' });
    expect(c.ios?.associatedDomains).toEqual(['applinks:seaznsports.com']);
    expect(c.ios?.bundleIdentifier).toBe('com.seazn.capture');
    expect(c.ios?.supportsTablet).toBe(false);
    expect(c.ios?.buildNumber).toMatch(/^[1-9]\d*$/);
  });

  it('links iOS to the staging host with neither variable, on the dev twin', () => {
    const c = resolve({ APP_VARIANT: undefined, EXPO_PUBLIC_SEAZN_ENV: undefined });
    expect(c.ios?.associatedDomains).toEqual(['applinks:stg.seaznsports.com']);
    expect(c.ios?.bundleIdentifier).toBe('com.seazn.capture.dev');
  });

  it('says why iOS asks for the camera and what motion is for, never asks for the microphone, and keeps other plist keys', () => {
    const c = resolve({});
    expect(c.ios?.infoPlist).toEqual({
      UIRequiresFullScreen: true,
      NSCameraUsageDescription: 'Scan a Seazn code to score a match.',
      NSMotionUsageDescription: 'Reads how the phone is held, to turn the screen.',
      CFBundleLocalizations: ['en', 'es', 'fr', 'nl'],
      ITSAppUsesNonExemptEncryption: false,
    });
  });

  it('lists the four languages for iOS, so the scanner’s own words follow the phone’s', () => {
    expect(resolve({}).ios?.infoPlist?.CFBundleLocalizations).toEqual(['en', 'es', 'fr', 'nl']);
  });
});
