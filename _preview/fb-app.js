export function initializeApp(config={}) { return {name:config.projectId||'[DEFAULT]',options:config}; }
export function getApp() { return {name:'[DEFAULT]',options:{}}; }
export function getApps() { return [getApp()]; }
