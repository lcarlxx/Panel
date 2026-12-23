import React from "react";

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const message = error instanceof Error ? error.message : String(error);
    return { hasError: true, message };
  }

  override componentDidCatch(error: unknown): void {
    console.error("Panel UI error boundary caught:", error);
  }

  override render() {
    if (this.state.hasError) {
      return (
        <main
          role="alert"
          style={{
            minHeight: "100%",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "2rem",
            background: "var(--bg-canvas)",
            color: "var(--text-primary)",
            fontFamily: "var(--font-body)",
          }}
        >
          <div
            style={{
              maxWidth: "34rem",
              width: "100%",
              background: "var(--bg-surface)",
              border: "var(--border-width) solid var(--ink-border)",
              boxShadow: "var(--shadow-offset)",
              padding: "1.5rem",
            }}
          >
            <h1 style={{ margin: "0 0 0.5rem", fontFamily: "var(--font-display)" }}>
              Panel ran into an error
            </h1>
            <p style={{ margin: "0 0 1rem", color: "var(--text-secondary)", lineHeight: 1.5 }}>
              {this.state.message || "An unexpected interface error occurred."}
            </p>
            <button
              type="button"
              className="btn btn-accent"
              onClick={() => window.location.reload()}
            >
              Reload Panel
            </button>
          </div>
        </main>
      );
    }
    return this.props.children;
  }
}
