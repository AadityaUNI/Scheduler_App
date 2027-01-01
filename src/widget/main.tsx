import React from 'react';
import { createRoot } from 'react-dom/client';
import '../widget.css';
import { WidgetApp } from './WidgetApp';

const rootEl = document.getElementById('widget-root');
if (rootEl) {
  // Keep flex layout and scrolling identical to direct body children without inline style attributes.
  rootEl.style.display = 'flex';
  rootEl.style.flexDirection = 'column';
  rootEl.style.flex = '1';
  rootEl.style.minHeight = '0';
  createRoot(rootEl).render(
    <React.StrictMode>
      <WidgetApp />
    </React.StrictMode>
  );
}
