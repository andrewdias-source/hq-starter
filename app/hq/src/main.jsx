import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';

// The app's name, your own account and which screens are on come from hq.config.json (GET /api/config).
// They load once, before the first screen draws: window.HQ.
const start = (cfg) => {
  window.HQ = { appName: 'HQ', house: {}, owner: {}, clientsLabel: 'Clients', features: {}, ...(cfg || {}) };
  document.title = window.HQ.appName;
  createRoot(document.getElementById('root')).render(<App />);
};
fetch('/api/config').then((r) => (r.ok ? r.json() : null)).catch(() => null).then(start);
