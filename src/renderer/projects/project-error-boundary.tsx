import { Component, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
  fallback(retry: () => void): ReactNode;
}

export class ProjectErrorBoundary extends Component<Props> {
  state = { failed: false, staleBuild: false };

  static getDerivedStateFromError(error: unknown) {
    const staleBuild = error instanceof Error && error.message.includes('Chunk is from another build');
    return { failed: true, staleBuild };
  }

  componentDidCatch(error: Error) {
    console.error('[Project] Failed to render workspace', error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return this.props.fallback(() => {
      // Re-importing a chunk from a different HMR runtime cannot repair the running bundle.
      if (this.state.staleBuild) window.location.reload();
      else this.setState({ failed: false, staleBuild: false });
    });
  }
}
