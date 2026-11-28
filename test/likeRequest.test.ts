import { describe, expect, it } from 'vitest';
import { likeRequest } from '../src/shared/like';

describe('likeRequest', () => {
  it('likes with a structured video target, not a bare string', () => {
    expect(likeRequest('piYA-wzesOo', true)).toEqual({
      endpoint: '/like/like',
      body: { target: { videoId: 'piYA-wzesOo' } }
    });
  });

  it('removes the rating through the matching endpoint', () => {
    expect(likeRequest('piYA-wzesOo', false)).toEqual({
      endpoint: '/like/removelike',
      body: { target: { videoId: 'piYA-wzesOo' } }
    });
  });
});
