import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';

function Application() {
  return (
    <>
      <div className="flex justify-end px-3 py-2 sm:px-5">
        <a
          href="https://wa.me/254729620384"
          target="_blank"
          rel="noopener noreferrer"
          className="rounded-lg bg-green-500 px-3 py-1.5 text-xs font-semibold text-purple-950 transition hover:bg-green-400 focus:outline-none focus:ring-2 focus:ring-green-700"
        >
          Contact to Register
        </a>
      </div>
      <App />
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <Application />
    </ErrorBoundary>
  </React.StrictMode>
);
