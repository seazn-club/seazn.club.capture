// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { createFakeSurfaces } from './fakeSurfaces';

afterEach(cleanup);

describe('the fake surfaces', () => {
  it('renders the preview, and it is the port’s only surface', () => {
    const surfaces = createFakeSurfaces();
    render(createElement(surfaces.Preview));
    expect(screen.getByTestId('preview')).toBeTruthy();
    expect(Object.keys(surfaces).filter((key) => /^[A-Z]/.test(key))).toEqual(['Preview']);
  });

  it('crashes the preview on demand and renders it again once restored', () => {
    const surfaces = createFakeSurfaces();
    surfaces.crashPreview();
    expect(() => render(createElement(surfaces.Preview))).toThrow('preview crashed');
    surfaces.restorePreview();
    render(createElement(surfaces.Preview));
    expect(screen.getByTestId('preview')).toBeTruthy();
  });
});
