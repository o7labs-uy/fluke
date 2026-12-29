import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FLUKE_MARK_PATH } from '@/features/director/ui/FlukeMark';

const SLOW_AFTER_MS = 6000;

/** Full-window startup screen: the mark is a whale's fluke, so it surfaces. */
export function LoadingScreen() {
  const { t } = useTranslation('common');
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);

  const tail = (
    <g className="fluke-dive-tail">
      <path d={FLUKE_MARK_PATH} transform="translate(70 35)" />
    </g>
  );

  return (
    <div
      role="status"
      className="fluke-dive flex h-screen flex-col items-center justify-center bg-primary px-double text-center"
    >
      <svg viewBox="0 0 240 190" width={264} aria-hidden>
        <defs>
          <clipPath id="fluke-dive-air">
            <rect width="240" height="120" />
          </clipPath>
          <linearGradient id="fluke-dive-fade" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#fff" stopOpacity="0.28" />
            <stop offset="1" stopColor="#fff" stopOpacity="0" />
          </linearGradient>
          <mask id="fluke-dive-water">
            <rect
              y="122"
              width="240"
              height="58"
              fill="url(#fluke-dive-fade)"
            />
          </mask>
        </defs>
        <g clipPath="url(#fluke-dive-air)">{tail}</g>
        <g mask="url(#fluke-dive-water)">
          <g transform="matrix(1 0 0 -1 0 240)">{tail}</g>
        </g>
        <ellipse
          className="fluke-dive-ripple"
          cx="120"
          cy="121"
          rx="96"
          ry="9"
        />
        <ellipse
          className="fluke-dive-ripple"
          cx="120"
          cy="121"
          rx="96"
          ry="9"
        />
      </svg>
      <span className="text-[26px] font-semibold leading-none tracking-tight text-high">
        fluke
      </span>
      <p className="m-0 mt-base text-balance min-h-[2.75rem] max-w-[320px] text-sm leading-relaxed text-low">
        {t(slow ? 'states.startingUp' : 'states.loading')}
      </p>
    </div>
  );
}
