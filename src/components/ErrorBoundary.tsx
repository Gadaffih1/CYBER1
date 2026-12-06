import React from 'react';
import { ShieldAlert, RotateCcw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  public state: State = { hasError: false, message: '' };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message || 'An unexpected application error occurred.' };
  }

  public componentDidCatch(error: Error) {
    console.error('GADSA ErrorBoundary caught error:', error);
  }

  public render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen gadsa-workspace-surface flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-white border border-purple-200 rounded-xl p-8">
            <div className="flex items-center gap-3 text-red-700 mb-3">
              <ShieldAlert className="w-6 h-6 shrink-0" />
              <h2 className="text-lg font-semibold text-purple-950">Application Safety Guard</h2>
            </div>
            <p className="text-sm text-slate-600 mb-4 leading-relaxed">
              An operation was safely intercepted. If this was a database permission or network error, check your account verification and retry.
            </p>
            <pre className="text-xs font-mono bg-purple-50 text-purple-950 p-3 rounded-lg overflow-auto max-h-40 mb-5">
              {this.state.message}
            </pre>
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, message: '' })}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-green-600 hover:bg-green-500 rounded-lg transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-4 h-4" />
              Reload View
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
