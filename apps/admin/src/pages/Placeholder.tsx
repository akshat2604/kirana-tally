export function Placeholder({ title, note }: { title: string; note: string }) {
  return (
    <section>
      <h2>{title}</h2>
      <p className="muted">{note}</p>
    </section>
  );
}
