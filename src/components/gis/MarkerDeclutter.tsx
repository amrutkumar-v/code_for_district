import { useEffect } from 'react';
import { useMap } from 'react-leaflet';

const GAP = 2;
const MAX_STEPS = 2; // Longer leader lines are harder to follow than a smaller label.

function overlaps(a: DOMRect, b: DOMRect, dy = 0) {
  return (
    a.left < b.right + GAP &&
    a.right + GAP > b.left &&
    a.top + dy < b.bottom + GAP &&
    a.bottom + dy + GAP > b.top
  );
}

/** First vertical shift, in label heights, that clears everything already placed. */
function findOffset(rect: DOMRect, placed: DOMRect[]) {
  const step = rect.height + GAP + 1;
  const offsets = [0];
  for (let i = 1; i <= MAX_STEPS; i += 1) offsets.push(i * step, -i * step);
  return offsets.find((o) => !placed.some((p) => overlaps(rect, p, o)));
}

function place(el: HTMLElement, rect: DOMRect, dy: number, placed: DOMRect[]) {
  if (dy !== 0) {
    el.style.transform = `translateY(${dy}px)`;
    el.style.setProperty('--nudge', `${Math.max(0, Math.abs(dy) - rect.height / 2)}px`);
    el.classList.add(dy > 0 ? 'marker-nudged-down' : 'marker-nudged-up');
  }
  placed.push(new DOMRect(rect.x, rect.y + dy, rect.width, rect.height));
}

/**
 * Keeps map labels readable. Check post labels are placed first and shrink to
 * their status dot and counts when space runs out. Incident tags follow; one
 * that cannot sit close to its point is hidden, and stays counted on its check
 * post label. Town and taluk names under a label are hidden too.
 */
export function MarkerDeclutter() {
  const map = useMap();

  useEffect(() => {
    const container = map.getContainer();
    let frame = 0;

    const byPosition = (selector: string) =>
      [...container.querySelectorAll<HTMLElement>(selector)]
        .map((el) => {
          el.style.transform = '';
          el.style.visibility = '';
          el.classList.remove('marker-compact', 'marker-nudged-up', 'marker-nudged-down');
          return { el, rect: el.getBoundingClientRect() };
        })
        .sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left);

    const layout = () => {
      const placed: DOMRect[] = [];
      // On phone-width maps there is never room for names; tap a label to read it.
      const narrow = container.clientWidth < 560;

      for (const { el, rect } of byPosition('.ecpms-cp-marker > div')) {
        let box = rect;
        if (narrow) {
          el.classList.add('marker-compact');
          box = el.getBoundingClientRect();
        }
        let dy = findOffset(box, placed);
        if (dy === undefined) {
          el.classList.add('marker-compact');
          box = el.getBoundingClientRect();
          dy = findOffset(box, placed);
        }
        place(el, box, dy ?? 0, placed);
      }

      for (const { el, rect } of byPosition('.ecpms-inc-marker > div')) {
        const dy = findOffset(rect, placed);
        if (dy === undefined) el.style.visibility = 'hidden';
        else place(el, rect, dy, placed);
      }

      for (const { el, rect } of byPosition('.ecpms-geo-label > span')) {
        if (placed.some((p) => overlaps(rect, p))) el.style.visibility = 'hidden';
        else placed.push(rect);
      }
    };

    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(layout);
    };

    // Markers are added and re-rendered by React, so watch the pane for new nodes.
    const observer = new MutationObserver(schedule);
    const pane = map.getPane('markerPane');
    if (pane) observer.observe(pane, { childList: true, subtree: true });
    map.on('zoomend moveend resize viewreset', schedule);
    schedule();

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      map.off('zoomend moveend resize viewreset', schedule);
    };
  }, [map]);

  return null;
}
