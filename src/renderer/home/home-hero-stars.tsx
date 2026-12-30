import { useEffect, useRef } from 'react';

const stars = [
  [8, 29], [13, 65], [18, 14], [24, 75], [29, 35], [35, 57], [39, 21],
  [44, 71], [51, 23], [56, 64], [62, 31], [67, 75], [74, 16], [81, 69],
  [86, 36], [91, 58], [95, 24]
] as const;

export function HomeHeroStars() {
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const art = container.current;
    if (!art) return;

    let visible = false;
    const updateAnimation = () => {
      art.toggleAttribute('data-animating', visible && !document.hidden);
    };
    const visibilityObserver = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      updateAnimation();
    });
    visibilityObserver.observe(art);
    document.addEventListener('visibilitychange', updateAnimation);
    return () => {
      visibilityObserver.disconnect();
      document.removeEventListener('visibilitychange', updateAnimation);
    };
  }, []);

  return <div ref={container} className="home-hero-art" aria-hidden="true">
    {stars.map(([x, y], index) => <span key={x} className="home-star" data-sparkle={index % 3 === 0 || undefined} style={{
      left: `${x}%`, top: `${y}%`, animationDelay: `-${index * 0.43}s`
    }} />)}
  </div>;
}
