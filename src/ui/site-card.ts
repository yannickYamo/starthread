/** Keep registry facts separate from simulated values in each ground site row. */
import type { SiteCard } from '../app/site-card';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export function renderSiteCard(card: SiteCard | null, on: { close: () => void; pick: (id: string) => void }): void {
  const box = document.getElementById('ground-card')!;
  box.hidden = card === null;
  if (!card) return;
  const rows = card.rows
    .map(
      (r) =>
        `<dt>${esc(r.label)}</dt><dd>${esc(r.value)} <span class="tag ${r.kind === 'modeled' || r.kind === 'assumed' ? 'warm' : ''}">${r.kind}</span></dd>`,
    )
    .join('');
  const facilities = card.facilities.length
    ? `<p class="label">facilities in this metro</p><div class="list">${card.facilities
        .map(
          (f) =>
            `<button type="button" class="row" data-site="${esc(f.id)}"><span class="v">${esc(f.name)}</span><span class="mono dim">${f.km} km</span></button>`,
        )
        .join('')}</div>`
    : '';
  const exchanges = card.exchanges.length
    ? `<p class="label">internet exchanges (Starlink ports)</p><ul class="small">${card.exchanges
        .map(
          (x) =>
            `<li><b>${esc(x.name)}</b> · ${esc(x.longName)} · ${x.ports} port${x.ports > 1 ? 's' : ''}, ${x.speedGbps} Gbps</li>`,
        )
        .join('')}</ul>`
    : '';
  box.innerHTML = `<div class="card-head"><h3>${esc(card.title)}</h3><button type="button" id="ground-card-close" aria-label="Close the site">×</button></div>
<p class="dim small">${esc(card.subtitle)}</p><dl class="kv">${rows}</dl>${facilities}${exchanges}<p class="dim small">${esc(card.note)}</p>`;
  document.getElementById('ground-card-close')!.onclick = on.close;
  for (const b of box.querySelectorAll<HTMLButtonElement>('[data-site]')) b.onclick = () => on.pick(b.dataset['site']!);
}
