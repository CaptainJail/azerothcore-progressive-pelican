/** Fondo ambiental con orbes de luz; puramente decorativo. */
export function AppBackdrop() {
  return (
    <div className="ambient-backdrop" aria-hidden="true">
      <span className="ambient-orb orb-amber" />
      <span className="ambient-orb orb-blue" />
      <span className="ambient-grid" />
    </div>
  );
}
