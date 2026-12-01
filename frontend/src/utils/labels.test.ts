import { describe, it, expect } from 'vitest';
import {
  MAX_LABELS, normalizeLabel, normalizeLabels, addLabel, removeLabel,
  labelMatches, collectLabels, labelFilterNeedle,
} from './labels';

describe('normalizeLabel', () => {
  it('trims and collapses whitespace', () => {
    expect(normalizeLabel('  summer   sale ')).toBe('summer sale');
  });
  it('strips quotes, backslashes and control characters', () => {
    expect(normalizeLabel('a"b\\c\u0007d')).toBe('abcd');
  });
  it('caps length at 40', () => {
    expect(normalizeLabel('x'.repeat(60))).toHaveLength(40);
  });
  it('returns empty for blank input', () => {
    expect(normalizeLabel('   ')).toBe('');
  });
});

describe('normalizeLabels', () => {
  it('handles null, non-arrays and mixed values', () => {
    expect(normalizeLabels(null)).toEqual([]);
    expect(normalizeLabels('hero')).toEqual([]);
    expect(normalizeLabels([' hero ', 42, 'HERO', ''])).toEqual(['hero']);
  });
  it('caps the list at MAX_LABELS', () => {
    const many = Array.from({ length: MAX_LABELS + 5 }, (_, i) => `l${i}`);
    expect(normalizeLabels(many)).toHaveLength(MAX_LABELS);
  });
});

describe('addLabel / removeLabel', () => {
  it('does not add blanks or case-insensitive duplicates', () => {
    expect(addLabel(['Hero'], '  ')).toEqual(['Hero']);
    expect(addLabel(['Hero'], 'hero')).toEqual(['Hero']);
  });
  it('appends new labels and removes case-insensitively', () => {
    expect(addLabel(['Hero'], 'Summer sale')).toEqual(['Hero', 'Summer sale']);
    expect(removeLabel(['Hero', 'Summer sale'], 'hero')).toEqual(['Summer sale']);
  });
  it('stops at MAX_LABELS', () => {
    const full = Array.from({ length: MAX_LABELS }, (_, i) => `l${i}`);
    expect(addLabel(full, 'extra')).toHaveLength(MAX_LABELS);
  });
});

describe('labelMatches', () => {
  it('matches exact elements case-insensitively only', () => {
    expect(labelMatches(['art', 'hero'], 'ART')).toBe(true);
    expect(labelMatches(['cart'], 'art')).toBe(false);
    expect(labelMatches(null, 'art')).toBe(false);
  });
});

describe('collectLabels', () => {
  it('flattens, dedupes case-insensitively and sorts', () => {
    expect(collectLabels([{ labels: ['b', 'A'] }, { labels: ['a', 'c'] }, {}]))
      .toEqual(['A', 'b', 'c']);
    expect(collectLabels([{ labels: null }, { labels: 'x' }])).toEqual([]);
  });
});

describe('labelFilterNeedle', () => {
  it('anchors the label with JSON quotes', () => {
    expect(labelFilterNeedle('art')).toBe('"art"');
  });
});

describe('collectLabels over a tenant vocabulary', () => {
  it('does not cap the aggregate at MAX_LABELS', () => {
    const records = Array.from({ length: MAX_LABELS + 3 }, (_, i) => ({ labels: [`v${i}`] }));
    expect(collectLabels(records)).toHaveLength(MAX_LABELS + 3);
  });
});

describe('labelFilterNeedle with special characters', () => {
  it('strips quotes and backslashes so the JSON needle stays exact', () => {
    expect(labelFilterNeedle('a"b\\c')).toBe('"abc"');
  });
});
