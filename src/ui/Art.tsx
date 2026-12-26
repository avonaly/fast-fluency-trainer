import type { ComponentChildren } from 'preact';

// One hand-drawn set for the child's screens: a line drawing on a soft disc. Emoji
// look different on every platform and can't follow the theme; these use its colours.

type Tone = 'good' | 'gentle' | 'accent';

function Art({ tone, children }: { tone: Tone; children: ComponentChildren }) {
  return (
    <div class={`art art-${tone}`} aria-hidden="true">
      <svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
        {children}
      </svg>
    </div>
  );
}

export const Sprout = () => (
  <Art tone="good">
    <path d="M32 53V30" />
    <path class="fill" d="M32 37c0-9-6.5-14.5-18-14.5C14 32.5 20.5 38 32 37Z" />
    <path class="fill" d="M32 30c0-10.5 7-17 19-17 0 11.5-7 18-19 17Z" />
    <path d="M21 53h22" />
  </Art>
);

export const Star = () => (
  <Art tone="gentle">
    <path class="sun" d="M32 11l6.5 13.4 14.7 2-10.7 10.3 2.6 14.600L32 44.300l-13.1 7 2.6-14.600L10.8 26.400l14.7-2Z" />
  </Art>
);

export const Moon = () => (
  <Art tone="accent">
    <path class="fill" d="M49 38.500A19 19 0 1 1 26.5 13 15.5 15.5 0 0 0 49 38.500Z" />
    <path d="M44 13v7M40.5 16.500h7M53 25v.01" />
  </Art>
);

export const Teacup = () => (
  <Art tone="gentle">
    <path d="M23 18c0-3 2-4 2-7M32 18c0-3 2-4 2-7M41 18c0-3 2-4 2-7" stroke-width="2.5" opacity="0.6" />
    <path class="fill" d="M16 25h30v12c0 8.3-6.7 14-15 14s-15-5.7-15-14V25Z" />
    <path d="M46 29h3a5.5 5.5 0 0 1 0 11h-3.500M15 56h32" />
  </Art>
);

export const PhoneAdd = () => (
  <Art tone="accent">
    <rect class="fill" x="19" y="9" width="26" height="46" rx="6" />
    <path d="M32 24v14M25 31h14M30 49h4" />
  </Art>
);

/** The iOS Share symbol, to match against the button in Safari. */
export const ShareIcon = () => (
  <svg class="share-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M12 15V3M8 6.5 12 2.500l4 4M8 10H5.500v11.500h13V10H16" />
  </svg>
);
