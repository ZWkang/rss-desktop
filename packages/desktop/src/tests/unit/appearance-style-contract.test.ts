import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const globalCss = readFileSync(resolve(process.cwd(), 'src/styles/global.css'), 'utf8');
const workspaceSource = readFileSync(resolve(process.cwd(), 'src/components/feed-workspace.tsx'), 'utf8');

describe('appearance CSS public contract', () => {
  test.each(['terracotta', 'cool-blue', 'teal', 'amber', 'rose'])(
    '%s has light and dark semantic accent tokens',
    (accent) => {
      const lightRule = readRule(`:root[data-accent='${accent}']`);
      const darkRule = readRule(`:root.dark[data-accent='${accent}']`);
      expect(lightRule).toMatch(/--primary:\s*#[0-9a-f]{6}/i);
      expect(lightRule).toMatch(/--primary-foreground:\s*#[0-9a-f]{6}/i);
      expect(lightRule).toMatch(/--ring:\s*#[0-9a-f]{6}/i);
      expect(darkRule).toMatch(/--primary:\s*#[0-9a-f]{6}/i);
      expect(darkRule).toMatch(/--primary-foreground:\s*#[0-9a-f]{6}/i);
      expect(darkRule).toMatch(/--ring:\s*#[0-9a-f]{6}/i);
      expect(
        contrastRatio(property(lightRule, '--primary'), property(lightRule, '--primary-foreground')),
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(property(darkRule, '--primary'), property(darkRule, '--primary-foreground')),
      ).toBeGreaterThanOrEqual(4.5);
      expect(globalCss.indexOf(`:root.dark[data-accent='${accent}']`)).toBeGreaterThan(
        globalCss.indexOf(`:root[data-accent='${accent}']`),
      );
    },
  );

  test('high contrast overrides the requested neutral semantic layers in both themes', () => {
    const lightRule = readRule(":root[data-high-contrast='true']");
    const darkRule = readRule(":root.dark[data-high-contrast='true']");
    for (const rule of [lightRule, darkRule]) {
      expect(rule).toMatch(/--muted-foreground:/);
      expect(rule).toMatch(/--border:/);
      expect(rule).toMatch(/--input:/);
      expect(rule).toMatch(/--card:/);
      expect(rule).not.toMatch(/--primary(?:-foreground)?:/);
      expect(rule).not.toMatch(/--ring:/);
    }
    expect(globalCss.indexOf(":root.dark[data-high-contrast='true']")).toBeGreaterThan(
      globalCss.indexOf(":root[data-high-contrast='true']"),
    );
  });

  test('reader text and only the named workspace surfaces consume appearance variables', () => {
    expect(globalCss).toMatch(/\.entry-article\s*\{[^}]*font-size:\s*var\(--reader-font-size\)/s);
    expect(globalCss).toMatch(/\.entry-list-item-content\s*\{[^}]*--workspace-entry-padding/s);
    expect(globalCss).toMatch(/\.source-list-item\s*\{[^}]*--workspace-source-padding/s);
    expect(globalCss).toMatch(/\.reader-content-card\s*\{[^}]*--reader-content-padding/s);

    expect(workspaceSource).toContain('entry-list-item-content');
    expect(workspaceSource).toContain('entry-list-item-selection-control');
    expect(workspaceSource).toContain('entry-list-item-action');
    expect(workspaceSource).toContain('source-list-item');
    expect(workspaceSource).toContain('reader-content-card');

    expect(selectorsUsing('--workspace-entry-padding')).toEqual([
      '.appearance-preview-list-row',
      '.entry-list-item-content',
    ]);
    expect(selectorsUsing('--workspace-entry-control-inset')).toEqual([
      '.entry-list-item-action',
      '.entry-list-item-selection-control',
    ]);
    expect(selectorsUsing('--workspace-source-padding')).toEqual(['.source-list-item']);
    expect(selectorsUsing('--reader-content-padding')).toEqual(['.reader-content-card']);
  });

  test.each(['compact', 'default', 'relaxed'])('%s defines the finite workspace density variables', (density) => {
    expect(globalCss).toContain(`:root[data-density='${density}']`);
  });

  test('reduced motion collapses both transitions and tooltip animations', () => {
    expect(globalCss).toMatch(
      /@media \(prefers-reduced-motion: reduce\)[\s\S]*animation-duration:\s*0\.01ms !important;[\s\S]*animation-iteration-count:\s*1 !important;[\s\S]*transition-duration:\s*0\.01ms !important;/,
    );
  });
});

function readRule(selector: string): string {
  const start = globalCss.indexOf(`${selector} {`);
  expect(start, `missing CSS selector ${selector}`).toBeGreaterThanOrEqual(0);
  const bodyStart = globalCss.indexOf('{', start) + 1;
  const bodyEnd = globalCss.indexOf('}', bodyStart);
  return globalCss.slice(bodyStart, bodyEnd);
}

function property(rule: string, name: string): string {
  const match = new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, 'i').exec(rule);
  if (match?.[1] === undefined) throw new Error(`Missing ${name} in CSS rule`);
  return match[1];
}

function contrastRatio(first: string, second: string): number {
  const firstLuminance = luminance(first);
  const secondLuminance = luminance(second);
  return (Math.max(firstLuminance, secondLuminance) + 0.05) / (Math.min(firstLuminance, secondLuminance) + 0.05);
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255);
  return channels.reduce((total, channel, index) => {
    const linear = channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    return total + linear * [0.2126, 0.7152, 0.0722][index]!;
  }, 0);
}

function selectorsUsing(variable: string): string[] {
  return [...globalCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((match) => match[2]?.includes(`var(${variable})`))
    .flatMap((match) => match[1]?.split(',') ?? [])
    .map((selector) => selector.trim())
    .sort();
}
