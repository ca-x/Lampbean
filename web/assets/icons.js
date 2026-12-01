export const iconPaths = {
 controls:'M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z M3 9h18 M8 9v11',
 type:'M3 19 9 5l6 14M5 14h8 M21 19v-6a2.5 2.5 0 0 0-5 0m5 2h-3a2 2 0 0 0 0 4h3',
 single:'M7 3h10a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z M9 8h6m-6 4h6m-6 4h6',
 spread:'M12 6c-3-2-6-2-10-1v14c4-1 7-1 10 1 3-2 6-2 10-1V5c-4-1-7-1-10 1zm0 0v14',
 moon:'M20.5 15.1A9 9 0 0 1 8.9 3.5 9 9 0 1 0 20.5 15.1z',
 back:'m14 5-7 7 7 7',prev:'m14 6-6 6 6 6',next:'m9 6 6 6-6 6',
 close:'m6 6 12 12 M18 6 6 18', find:'M15 15l5 5 M17 10A7 7 0 1 1 3 10a7 7 0 1 1 14 0',
 notes:'M5 3.5h13a1 1 0 0 1 1 1v15H6a2 2 0 0 1-2-2V5a1.5 1.5 0 0 1 1-1.5z M4.5 17h14 M8 4v9 M11 8h4',
 bookmark:'M6 4h12v17l-6-4-6 4z', contents:'M4 6h2 M9 6h11 M4 12h2 M9 12h11 M4 18h2 M9 18h11',
 assistant:'M4 4h16v12H9l-5 4z M12 7v6 M9 10h6',
 listen:'M4 13v-2a8 8 0 0 1 16 0v2 M4 13h3a1 1 0 0 1 1 1v5H5a1 1 0 0 1-1-1z M20 13h-3a1 1 0 0 0-1 1v5h3a1 1 0 0 0 1-1z',
 more:'M4 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0 M11 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0 M18 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0'
};
export function decorateIcons() {
 for (const b of document.querySelectorAll('[data-icon]')) {
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),path=document.createElementNS(svg.namespaceURI,'path');
  svg.setAttribute('viewBox','0 0 24 24'); svg.setAttribute('aria-hidden','true');
  path.setAttribute('d',iconPaths[b.dataset.icon]); svg.append(path); b.prepend(svg);
}
}
