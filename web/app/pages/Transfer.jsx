import React, {useEffect, useRef, useState} from 'react';
import './pages.css';

function TransferPanel({lang, t}) {
  const frame = useRef(null);
  const [height, setHeight] = useState(360);
  useEffect(() => {
    function message({source, origin, data}) {
      if (origin !== location.origin || source !== frame.current?.contentWindow) return;
      if (data?.type === 'lampbean-transfer-size' && Number.isFinite(data.height) && data.height > 0) {
        setHeight(Math.ceil(data.height));
      }
      if (data?.type === 'lampbean-transfer-login') {
        window.dispatchEvent(new Event('lampbean-session-expired'));
      }
    }
    window.addEventListener('message', message);
    return () => window.removeEventListener('message', message);
  }, []);
  return <iframe ref={frame} className="transfer-frame" style={{height}}
    title={t('设备传书', 'Device transfer')} src={'/transfer?' + new URLSearchParams({lang, view: 'library'})}/>;
}

export default function Transfer({lang, t, offline, user}) {
  return <section className="lb-page transfer-page">
    <header className="lb-header"><h1>{t('传书', 'Transfer')}</h1></header>
    {offline ? <p className="lb-subtle" role="status">{t('重新联网后即可传书。', 'Reconnect to transfer books.')}</p> :
      <TransferPanel key={user.id + ':' + lang} lang={lang} t={t}/>}
  </section>;
}
