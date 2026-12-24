/** The Ground pane: the list of documented sites with their sources, and the selected site's card (filed, declared
 * and modeled values side by side). Selecting a site on the globe or in the list opens it here. */
import * as sheet from '../ui/sheet';
import { renderSiteCard } from '../ui/site-card';
import { COPY } from '../ui/copy';
import { writeParam } from './options';
import { siteCard } from './site-card';
import type { GroundNetwork } from './ground-network';
import type { Understand } from './understand';

export function renderGroundPane(ground: GroundNetwork, understand: Understand, rerender: () => void): void {
  const n = ground.nodes;
  const count = (k: string) => n.filter((x) => x.kind === k).length;
  const srcs = ground.sources.map((d) => d.attribution.split(/[.;]/)[0]).join(' · ');
  const meta = n.length
    ? `${n.length} sites: ${count('gateway')} gateway-like, ${count('pop')} points of presence at city precision, ${count('facility')} facilities, ${ground.exchanges.length} internet exchanges. Sources: ${srcs}. ${COPY.groundCaveat}`
    : COPY.groundLoading;
  const select = (id: string | null) => {
    if (!ground.enabled) ground.setEnabled(true);
    ground.select(id);
    writeParam('node', ground.selectedId);
    rerender();
  };
  sheet.renderGround(ground.nodes, ground.enabled, ground.selectedId, meta, {
    toggle: () => {
      ground.setEnabled(!ground.enabled);
      rerender();
    },
    pick: (id) => select(ground.selectedId === id ? null : id),
  });
  const node = n.find((x) => x.id === ground.selectedId) ?? null;
  const l = understand.ladder;
  const used = node && l ? l.gatewaysUsed.find((g) => g.id === node.id) : undefined;
  renderSiteCard(
    node
      ? siteCard(node, {
          around: ground.around(node),
          inView: ground.losCount(),
          maskDeg: understand.input?.assumptions.gatewayMaskDeg.value ?? 25,
          routed:
            used && understand.input
              ? { mbps: used.mbps, capacityMbps: used.capacityMbps, place: understand.placeLabel() }
              : null,
          modelRan: l !== null,
        })
      : null,
    { close: () => select(null), pick: (id) => select(id) },
  );
}
