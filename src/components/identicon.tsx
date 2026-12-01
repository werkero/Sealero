/**
 * Deterministic geometric avatar (identicon) generated from an email address.
 * The same email always yields the same 5x5 mirrored pattern and hue.
 * Rendered locally as inline SVG: no network request, so it works offline
 * and leaks nothing to a third-party avatar service.
 */

// FNV-1a: small deterministic string hash, good enough for seeding a pattern.
function hashString(value: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

// mulberry32: small deterministic PRNG.
function mulberry32(seed: number): () => number {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function identiconPattern(email: string): { hue: number; cells: boolean[] } {
  const rand = mulberry32(hashString(email.trim().toLowerCase()));
  const hue = Math.floor(rand() * 360);
  const cells: boolean[] = new Array(25).fill(false);
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 3; col++) {
      const filled = rand() > 0.5;
      cells[row * 5 + col] = filled;
      cells[row * 5 + (4 - col)] = filled;
    }
  }
  return { hue, cells };
}

export function EmailIdenticon({ email }: { email: string }) {
  const { hue, cells } = identiconPattern(email);
  return (
    <svg viewBox="0 0 5 5" className="size-full rounded-[inherit]" aria-hidden="true">
      <rect width="5" height="5" fill={`hsl(${hue}, 65%, 86%)`} />
      {cells.map((filled, index) =>
        filled ? (
          <rect
            key={index}
            x={index % 5}
            y={Math.floor(index / 5)}
            width="1"
            height="1"
            fill={`hsl(${hue}, 70%, 45%)`}
          />
        ) : null,
      )}
    </svg>
  );
}
