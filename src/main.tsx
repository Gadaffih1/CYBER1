import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { PublicRegistration } from './components/registration/PublicRegistration.tsx';
import './index.css';

function Application() {
  const [registering, setRegistering] = useState(false);

  return (
    <>
      <App />
      <button
        type="button"
        onClick={() => setRegistering(true)}
        className="fixed right-5 top-4 z-40 rounded-xl bg-green-500 px-4 py-2.5 text-sm font-bold text-purple-950 shadow-lg transition hover:bg-yellow-300 focus:outline-none focus:ring-2 focus:ring-white"
      >
        Register Cyber
      </button>
      {registering && <PublicRegistration onClose={() => setRegistering(false)} />}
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
