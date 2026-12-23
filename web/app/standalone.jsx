import React from 'react';
import {IconMotion} from './Glyph.jsx';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {Button} from '@cloudflare/kumo/components/button';
import {I18nProvider} from 'react-aria-components';

export function mount(target,element) {
  const root=createRoot(target);
  const render=node=>root.render(<I18nProvider locale={document.documentElement.lang||'en'}><IconMotion>{node}</IconMotion></I18nProvider>);
  flushSync(()=>render(element));
  return {render,unmount:()=>root.unmount()};
}

export function Action({children,variant='ghost',...props}) {
  return <Button type="button" variant={variant} {...props}>{children}</Button>;
}
