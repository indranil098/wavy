/**
 * Dev-only mock harness (served at /mock.html by the vite dev server).
 * Stubs the Electron preload bridge (`window.wavy`) with deterministic local
 * data so the renderer can be previewed in a plain browser — no Electron,
 * no network, no account. Real playback is not wired up: `resolve` returns
 * null, so pressing play shows the error state, which is fine for design work.
 *
 * Kept out of the production build: only main.tsx / attest.html are packaged
 * (see electron.vite.config.ts renderer rollupOptions).
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import './installMock';
import App from '../App';
import '../styles/tokens.css';
import '../styles/app.css';
import '../styles/player.css';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
