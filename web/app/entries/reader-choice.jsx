import React, {useState} from 'react';
import {Select} from '@cloudflare/kumo/components/select';
import {mount} from '../standalone.jsx';

export function ReaderChoice({onValueChange, ...props}) {
  const dialog = document.getElementById('dialog');
  return <Select className="reader-choice-trigger" container={dialog} collisionBoundary={dialog}
    {...props} onValueChange={value => { if (value !== null) onValueChange(value); }}/>;
}

export function mountReaderChoice(target, {initial, change, ...props}) {
  function Choice({disabled}) {
    const [selected, setSelected] = useState(initial);
    return <ReaderChoice {...props} value={selected} disabled={disabled}
      onValueChange={next => { setSelected(next); change?.(next); }}/>;
  }
  const {render, unmount} = mount(target, <Choice disabled={false}/>);
  return {unmount, setDisabled: disabled => render(<Choice disabled={disabled}/>)};
}
