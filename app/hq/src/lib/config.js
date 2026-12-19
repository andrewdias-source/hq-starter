// Read the settings main.jsx loaded from hq.config.json. Safe before they load.
export const cfg = () => window.HQ || { appName: 'HQ', house: {}, owner: {}, clientsLabel: 'Clients', features: {} };
export const appName = () => cfg().appName || 'HQ';
export const houseName = () => cfg().house?.name || 'Me';
export const houseShort = () => houseName().split(' ')[0];
export const clientsLabel = () => cfg().clientsLabel || 'Clients';
export const on = (feature) => !!cfg().features?.[feature];
