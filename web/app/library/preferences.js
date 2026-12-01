import { useState } from 'react';

const session = new Map();

export function usePreference(name, values) {
  const key = 'lampbean.' + name;
  const [choice, setChoice] = useState(() => {
    let value = session.get(key);
    try { value ??= localStorage.getItem(key); } catch { /* Storage may be disabled. */ }
    return values.includes(value) ? value : values[0];
  });
  function choose(value) {
    if (!values.includes(value)) return;
    setChoice(value);
    try {
      localStorage.setItem(key, value);
      session.delete(key);
    } catch { session.set(key, value); }
  }
  return [choice, choose];
}
