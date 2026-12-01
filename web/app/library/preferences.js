import { useEffect, useState } from 'react';

const session = new Map();

export function usePreference(name, values, restore) {
  const key = 'lampbean.' + name;
  const [{choice, legacy}, setChoice] = useState(() => {
    let value = session.get(key);
    try { value ??= localStorage.getItem(key); } catch { /* Storage may be disabled. */ }
    if (values.includes(value)) return {choice:value};
    const restored = restore?.(value);
    return values.includes(restored) ? {choice:restored, legacy:value} : {choice:values[0]};
  });
  useEffect(() => {
    if (legacy == null) return;
    try {
      if (localStorage.getItem(key) === legacy) localStorage.setItem(key, choice);
    } catch { /* The restored choice is still available in this view. */ }
  }, [choice, key, legacy]);
  function choose(value) {
    if (!values.includes(value)) return;
    setChoice({choice:value});
    try {
      localStorage.setItem(key, value);
      session.delete(key);
    } catch { session.set(key, value); }
  }
  return [choice, choose];
}
