// SPDX-License-Identifier: MPL-2.0
import { describe, expect, it } from 'vitest';
import { doc, h, p, t } from '../../src/markdown/test-builders';
import { scoreAgainst, toBody } from './score';

describe('scoreAgainst', () => {
  const body = '# Title\n\nOne\n\nTwo\n';

  it('returns empty lists for two identical bodies', () => {
    expect(scoreAgainst(body, body)).toEqual({ missing: [], extra: [] });
  });

  it('lists a paragraph the expected body has and the actual one lacks as missing', () => {
    const r = scoreAgainst('# Title\n\nTwo\n', body);
    expect(r.missing).toEqual(['One\n']);
    expect(r.extra).toEqual([]);
  });

  it('lists an added paragraph as extra', () => {
    const r = scoreAgainst('# Title\n\nOne\n\nSurprise\n\nTwo\n', body);
    expect(r.missing).toEqual([]);
    expect(r.extra).toEqual(['Surprise\n']);
  });

  it('counts a block in the wrong place as both missing and extra', () => {
    const r = scoreAgainst('# Title\n\nTwo\n\nOne\n', body);
    expect(r.missing.length).toBe(1);
    expect(r.extra.length).toBe(1);
  });

  it('compares whole top-level blocks, so a list is one block', () => {
    const r = scoreAgainst('- a\n- b\n\nEnd\n', '- a\n- c\n\nEnd\n');
    expect(r.missing).toEqual(['- a\n- c\n']);
    expect(r.extra).toEqual(['- a\n- b\n']);
  });
});

describe('toBody', () => {
  it('serialises the normalised document', () => {
    expect(toBody({ doc: doc(h(1, t('Title')), p(t('Café'))), report: [] })).toBe('# Title\n\nCafé\n');
  });

  it('refuses a structurally invalid document', () => {
    expect(() => toBody({ doc: { type: 'doc', content: [{ type: 'heading', attrs: { level: 9 } }] }, report: [] })).toThrow();
  });
});
