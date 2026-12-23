import React, { createContext, useContext, useSyncExternalStore } from 'react';
import { useEink } from './useEink.js';

const Motion = createContext(false);
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
function listen(change) {
  reduced.addEventListener('change', change);
  return () => reduced.removeEventListener('change', change);
}

// Subscribe once per React root, not once for every book in a large shelf.
export function IconMotion({ children }) {
  const reduce = useSyncExternalStore(listen, () => reduced.matches);
  const eink = useEink();
  return <Motion.Provider value={!eink && !reduce}>{children}</Motion.Provider>;
}

export function Glyph({ as: Icon, ...props }) {
  const animate = useIconMotion();
  // Kubai animates SVG attributes directly. Remount to reset an in-flight hover.
  return <Icon key={String(animate)} {...props} trigger={animate ? 'auto' : 'none'}/>;
}

export function useIconMotion() {
  return useContext(Motion);
}
