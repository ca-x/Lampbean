import { useSyncExternalStore } from 'react';

function listen(callback) {
  window.addEventListener('lampbean-display', callback);
  return () => window.removeEventListener('lampbean-display', callback);
}
export function useEink() {
  return useSyncExternalStore(listen, () => window.lampbeanDisplay.enabled);
}
