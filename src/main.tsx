import '@fontsource-variable/plus-jakarta-sans';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { runStorageMigrations } from './lib/storage';
import './index.css';

// Run one-time idempotent localStorage migrations before React mounts
runStorageMigrations();

// Register relative-path Service Worker for PWA install & offline shell caching
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./sw.js', { scope: './' })
      .catch(() => {
        // Non-fatal if SW registration fails in restricted contexts
      });
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
