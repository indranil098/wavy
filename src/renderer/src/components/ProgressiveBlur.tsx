import { memo } from 'react';

/**
 * Progressive blur at a scrolling edge — content genuinely dissolves into the
 * page instead of fading under a flat tint.
 *
 * Six stacked backdrop-filter bands whose blur grows toward the edge. Each
 * band covers the slice from its inner boundary to the edge and is feathered
 * with a mask gradient, so neighbouring bands blend instead of seaming.
 * Because a backdrop-filter composites everything painted beneath it, the
 * bands compound near the edge (effective blur ≈ √Σbᵢ² ≈ 28px) while staying
 * near-invisible toward the content — the same read as the old ten-band
 * version, in half the layers. Every band is static: nothing repaints while
 * the list scrolls except the compositor's own blur pass.
 *
 * `.no-blur` (the Effects setting) swaps the bands for the flat gradient
 * scrim — see the `.pblur` rules in app.css.
 */

const BANDS = [0.75, 1.5, 3, 6, 12, 24];

function ProgressiveBlurInner({
  edge,
  height = 88
}: {
  edge: 'top' | 'bottom';
  /** region height in px */
  height?: number;
}) {
  const n = BANDS.length;
  // a bottom edge hugs the viewport's bottom, a top edge its top — the same
  // band stack works for both once the geometry is mirrored
  return (
    <div className={`pblur pblur-${edge}`} style={{ height }} aria-hidden="true">
      {BANDS.map((blur, i) => {
        // band i owns the slice from its inner boundary to the edge: band 0
        // spans the whole region, the strongest band only hugs the edge
        const inner = (i / n) * 100;
        const mask = `linear-gradient(${edge === 'bottom' ? 'to bottom' : 'to top'}, transparent 0%, black 40%)`;
        const box =
          edge === 'bottom'
            ? { top: `${inner}%`, bottom: 0 }
            : { bottom: `${inner}%`, top: 0 };
        return (
          <div
            key={i}
            className="pblur-band"
            style={{
              ...box,
              backdropFilter: `blur(${blur}px)`,
              WebkitBackdropFilter: `blur(${blur}px)`,
              maskImage: mask,
              WebkitMaskImage: mask
            }}
          />
        );
      })}
    </div>
  );
}

export const ProgressiveBlur = memo(ProgressiveBlurInner);
