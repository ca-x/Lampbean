export const iconPaths = {
 back:'m14 5-7 7 7 7',prev:'m14 6-6 6 6 6',next:'m9 6 6 6-6 6',
 close:'m6 6 12 12 M18 6 6 18', find:'M15 15l5 5 M17 10A7 7 0 1 1 3 10a7 7 0 1 1 14 0',
 notes:'M5 3.5h13a1 1 0 0 1 1 1v15H6a2 2 0 0 1-2-2V5a1.5 1.5 0 0 1 1-1.5z M4.5 17h14 M8 4v9 M11 8h4',
 bookmark:'M6 4h12v17l-6-4-6 4z', contents:'M4 6h2 M9 6h11 M4 12h2 M9 12h11 M4 18h2 M9 18h11',
 more:'M4 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0 M11 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0 M18 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0'
};
export function decorateIcons() {
 for (const b of document.querySelectorAll('[data-icon]')) {
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),path=document.createElementNS(svg.namespaceURI,'path');
  svg.setAttribute('viewBox','0 0 24 24'); svg.setAttribute('aria-hidden','true');
  path.setAttribute('d',iconPaths[b.dataset.icon]); svg.append(path); b.prepend(svg);
}
}
