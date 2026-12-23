import { describe, expect, it } from 'vitest';
import { parseEnv } from '../src/config/env';

describe('staff env', () => {
  it('defaults the staff service port', () => {
    expect(parseEnv({ NODE_ENV: 'test' }).PORT).toBe(4109);
  });
});
