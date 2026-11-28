/**
 * YouTube's like endpoints take a structured LikeTarget, not a bare video id.
 * youtubei.js v18 still builds `{ target: videoId }` in InteractionManager,
 * which the current API rejects with HTTP 400 INVALID_ARGUMENT. Keep the
 * payload in one pure helper so the wire shape is pinned by a unit test.
 */
export interface LikeRequest {
  endpoint: '/like/like' | '/like/removelike';
  body: { target: { videoId: string } };
}

export function likeRequest(videoId: string, liked: boolean): LikeRequest {
  return {
    endpoint: liked ? '/like/like' : '/like/removelike',
    body: { target: { videoId } }
  };
}
