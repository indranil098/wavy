export function ShelfSkeleton() {
  return (
    <section className="feed-section shelf-skeleton" aria-busy="true">
      <div className="skeleton-line" style={{ width: 180 }} />
      <div className="skeleton-row">
        {Array.from({ length: 6 }, (_, i) => (
          <div className="skeleton-card" key={i}>
            <div className="skeleton-art" />
            <div className="skeleton-line" style={{ width: '70%' }} />
            <div className="skeleton-line" style={{ width: '45%' }} />
          </div>
        ))}
      </div>
    </section>
  );
}
