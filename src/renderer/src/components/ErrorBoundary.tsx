import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/**
 * Last-ditch renderer error boundary — a thrown render error used to blank the
 * whole window with no message at all.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[wavy] renderer crash:', error, info.componentStack);
  }

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="crash-screen">
        <h1>Wavy hit an error</h1>
        <pre>{error.message}</pre>
        <button className="ghost-btn" onClick={() => this.setState({ error: null })}>
          Try again
        </button>
        <button className="ghost-btn" onClick={() => window.location.reload()}>
          Reload app
        </button>
      </div>
    );
  }
}
