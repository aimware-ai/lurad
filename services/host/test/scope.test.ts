import { describe, expect, it } from 'vitest';

import { renderScope } from '../src/scope.js';

describe('renderScope', () => {
  it('returns undefined when the exercise sets no scope', () => {
    expect(renderScope([])).toBeUndefined();
  });

  it('lists each in-scope host with its ports and forbids everything else', () => {
    const scope = renderScope([
      { host: 'web', ports: [8080, 9000] },
      { host: 'api', ports: [443] },
    ]);
    if (scope === undefined) throw new Error('expected scope text');
    expect(scope).toContain('# Authorised scope');
    expect(scope).toContain('- web: ports 8080, 9000');
    expect(scope).toContain('- api: ports 443');
    expect(scope).toContain('OUT OF SCOPE');
    // The in-scope hosts are named before the out-of-scope prohibition.
    expect(scope.indexOf('- web:')).toBeLessThan(scope.indexOf('OUT OF SCOPE'));
  });

  it('renders a single host and port', () => {
    expect(renderScope([{ host: 'web', ports: [8080] }])).toContain('- web: ports 8080');
  });
});
