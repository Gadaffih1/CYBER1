import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';

function Application() {
  return (
    <>
      <App />
      <a
        href="https://wa.me/254729620384"
        target="_blank"
        rel="noopener noreferrer"
        className="fixed right-5 top-4 z-40 rounded-xl bg-green-500 px-4 py-2.5 text-sm font-bold text-purple-950 shadow-lg transition hover:bg-green-400 focus:outline-none focus:ring-2 focus:ring-white"
      >
        Contact to Register
      </a>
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
