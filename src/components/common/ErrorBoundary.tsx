import { AlertTriangle, FolderOpen, RefreshCw, RotateCcw } from 'lucide-react';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { getTesseraAPI, isDesktopRuntime } from '../../services/tesseraClient';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  componentStack: string | null;
  showDetails: boolean;
}

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = {
    hasError: false,
    error: null,
    componentStack: null,
    showDetails: false,
  };

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return {
      hasError: true,
      error,
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[Tessera] Uncaught render error:', error, info);
    this.setState({ componentStack: info.componentStack ?? null });
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleRetry = () => {
    this.setState({
      hasError: false,
      error: null,
      componentStack: null,
      showDetails: false,
    });
  };

  private handleOpenStorage = async () => {
    try {
      const api = getTesseraAPI();
      const info = await api.system.getInfo();
      if (info.storageLocation) {
        await api.dialogs.revealInExplorer(info.storageLocation);
      }
    } catch {
      // Ignore if bridge unavailable
    }
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const message =
      this.state.error?.message ||
      'An unexpected error interrupted the workspace interface.';

    return (
      <div className="flex h-screen w-screen items-center justify-center bg-[var(--surface-canvas)] p-6 text-[var(--text-primary)]">
        <div className="tessera-float w-full max-w-[460px] rounded-[var(--radius-lg)] p-6">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--danger-soft)] text-[var(--danger)]">
              <AlertTriangle size={20} />
            </div>
            <div className="min-w-0 flex-1">
              <h1 className="text-[15px] font-semibold tracking-tight text-[var(--text-primary)]">
                Something went wrong
              </h1>
              <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
                {message}
              </p>
              <p className="mt-1.5 text-[11.5px] text-[var(--text-tertiary)]">
                Your saved boards and rolling backups remain intact on disk.
              </p>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={this.handleReload}
              className="inline-flex items-center gap-1.5 rounded-[6px] bg-[var(--accent-primary)] px-3.5 py-1.5 text-[12px] font-medium text-white hover:bg-[var(--accent-primary-hover)]"
            >
              <RefreshCw size={13} />
              <span>Reload Tessera</span>
            </button>
            <button
              type="button"
              onClick={this.handleRetry}
              className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
            >
              <RotateCcw size={13} />
              <span>Retry Render</span>
            </button>
            {isDesktopRuntime() && (
              <button
                type="button"
                onClick={() => void this.handleOpenStorage()}
                className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
              >
                <FolderOpen size={13} />
                <span>Open Storage Folder</span>
              </button>
            )}
          </div>

          {(this.state.error?.stack || this.state.componentStack) && (
            <div className="mt-4 border-t border-[var(--border-subtle)] pt-3">
              <button
                type="button"
                onClick={() =>
                  this.setState((s) => ({ showDetails: !s.showDetails }))
                }
                className="text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                {this.state.showDetails ? 'Hide details' : 'Show error details'}
              </button>
              {this.state.showDetails && (
                <pre className="font-mono-tech mt-2 max-h-40 overflow-auto rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-subtle)] p-2.5 text-[10.5px] leading-relaxed whitespace-pre-wrap text-[var(--text-secondary)]">
                  {this.state.error?.stack}
                  {this.state.componentStack
                    ? `\n\nComponent stack:${this.state.componentStack}`
                    : ''}
                </pre>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }
}
