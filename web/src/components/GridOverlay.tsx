export type GridMode = 'none' | 'mi' | 'jiu';

const C = 'rgba(179,58,43,0.5)';

export function GridOverlay({ mode, inset = '6%' }: { mode: GridMode; inset?: string }) {
  if (mode === 'none') return null;
  return (
    <div class="grid-overlay" style={{ inset }} aria-hidden="true">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none">
        {mode === 'mi' ? (
          <>
            <line x1="50" y1="0" x2="50" y2="100" stroke={C} stroke-width="0.6" stroke-dasharray="2 2" />
            <line x1="0" y1="50" x2="100" y2="50" stroke={C} stroke-width="0.6" stroke-dasharray="2 2" />
            <line x1="0" y1="0" x2="100" y2="100" stroke={C} stroke-width="0.5" stroke-dasharray="2 2" />
            <line x1="100" y1="0" x2="0" y2="100" stroke={C} stroke-width="0.5" stroke-dasharray="2 2" />
          </>
        ) : (
          <>
            <line x1="33.33" y1="0" x2="33.33" y2="100" stroke={C} stroke-width="0.6" stroke-dasharray="2 2" />
            <line x1="66.66" y1="0" x2="66.66" y2="100" stroke={C} stroke-width="0.6" stroke-dasharray="2 2" />
            <line x1="0" y1="33.33" x2="100" y2="33.33" stroke={C} stroke-width="0.6" stroke-dasharray="2 2" />
            <line x1="0" y1="66.66" x2="100" y2="66.66" stroke={C} stroke-width="0.6" stroke-dasharray="2 2" />
          </>
        )}
      </svg>
    </div>
  );
}
