import { useEffect } from 'preact/hooks';

export const MAX_DIGITS = 3;

interface Props {
  value: string;
  onChange: (v: string) => void;
  onEnter: () => void;
  onKey?: (key: string, prevValue: string) => void;
  disabled?: boolean;
}

/** On-screen number pad: 1–9, backspace, 0, enter. Physical keys also work. */
export function NumberPad({ value, onChange, onEnter, onKey, disabled }: Props) {
  const press = (k: string) => {
    if (disabled) return;
    if (k === 'back') {
      if (value) onKey?.('back', value);
      onChange(value.slice(0, -1));
    } else if (k === 'enter') {
      if (value) onEnter();
    } else if (value.length < MAX_DIGITS) {
      onKey?.(k, value);
      onChange(value === '0' ? k : value + k);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^[0-9]$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') press('back');
      else if (e.key === 'Enter') press('enter');
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Fire on pointerdown for responsiveness (no 300 ms click delay feel).
  const key = (k: string, label: preact.ComponentChildren, cls = '', aria?: string) => (
    <button
      type="button"
      class={`key ${cls}`}
      aria-label={aria ?? String(label)}
      data-key={k}
      disabled={k === 'enter' && (!value || disabled)}
      onPointerDown={(e) => {
        e.preventDefault();
        press(k);
      }}
      onClick={(e) => {
        // Keyboard / assistive activation (pointerdown already handled taps).
        if ((e as MouseEvent).detail === 0) press(k);
      }}
    >
      {label}
    </button>
  );

  return (
    <div class="pad">
      {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => key(d, d))}
      {key(
        'back',
        <svg width="34" height="26" viewBox="0 0 34 26" aria-hidden="true">
          <path
            d="M11 2h19a2 2 0 0 1 2 2v18a2 2 0 0 1-2 2H11L2 13z M16 8l10 10 M26 8 16 18"
            fill="none"
            stroke="currentColor"
            stroke-width="2.6"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>,
        'back',
        'Delete',
      )}
      {key('0', '0')}
      {key('enter', '✓', 'enter', 'Enter')}
    </div>
  );
}
