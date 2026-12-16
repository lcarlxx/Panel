export default function App() {
  return (
    <main className="panel-shell" style={{ padding: "2rem" }}>
      <h1
        style={{
          fontFamily: "var(--font-display)",
          letterSpacing: "-0.02em",
          textTransform: "uppercase",
          margin: 0,
        }}
      >
        Panel
      </h1>
      <p style={{ color: "var(--text-secondary)", fontFamily: "var(--font-mono)" }}>
        v0.1.0 · Offline Comic &amp; Document Reader
      </p>
    </main>
  );
}
