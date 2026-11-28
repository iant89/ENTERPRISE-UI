import { useRef } from 'react';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { usePosition } from './usePosition';

function Floating() {
  const anchorRef = useRef<HTMLButtonElement>(null);
  const floatingRef = useRef<HTMLDivElement>(null);
  const { style } = usePosition({ open: true, anchorRef, floatingRef, placement: 'bottom-start' });
  return (
    <>
      <button ref={anchorRef} data-testid="anchor" />
      <div ref={floatingRef} data-testid="floating" style={style} />
    </>
  );
}

describe('usePosition', () => {
  it('settles when the floating size depends on its own position', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1400 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 });
    const rect = (left: number, top: number, width: number, height: number) =>
      ({ left, top, width, height, x: left, y: top, right: left + width, bottom: top + height, toJSON: () => ({}) }) as DOMRect;
    const proto = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      if (this.dataset.testid === 'anchor') return rect(1340, 165, 28, 28);
      if (this.dataset.testid === 'floating') {
        // Shrinks as it moves right, like wrapping text clamped to the viewport edge.
        const left = parseFloat(this.style.left) || 0;
        return rect(left, 0, 273 - (left > 0 ? (left - 1118.8) * 0.97 : 0), 145.7);
      }
      return proto.call(this);
    };
    try {
      expect(() => render(<Floating />)).not.toThrow();
      const style = (document.querySelector('[data-testid="floating"]') as HTMLElement).style;
      expect(Number.isInteger(parseFloat(style.left))).toBe(true);
      expect(style.visibility).toBe('');
    } finally {
      HTMLElement.prototype.getBoundingClientRect = proto;
    }
  });
});
