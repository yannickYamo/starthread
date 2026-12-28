# StarThread

**How can every area have a satellite in view and still get so little capacity?**

StarThread is a browser-based Starlink simulator. Pick a location to see which satellites clear the horizon, which have a modeled path to a gateway, and how traffic competes for shared beams. Follow the simulation clock to see when the preferred satellite changes.

[Run locally](#run-locally) · [How the model works](docs/MODEL.md) · [Building with AI](docs/blog/building-starthread.md) · [Evidence](docs/EVIDENCE.md) · [Contribute](CONTRIBUTING.md)

![The place card for Paris in the October 2026 replay: satellites in view, share of modeled demand met, and handovers over the next ten minutes.](docs/place-card.png)

![France including overseas areas. With neighbouring demand the model allocated 5.8% of requested traffic. France alone received 44.7%.](docs/france.svg)

## One experiment you can repeat

In our simulation of France and its overseas territories, **all 2,429 populated areas** had an eligible satellite. Once neighbouring areas competed for bandwidth, the scheduler met all demand in 86 areas, some demand in 19 and none in 2,324. In total, the network carried **152.3 Gbps of the 2.63 Tbps requested**.

**All 86 areas where the network met demand in full were overseas.** On the mainland, 18 of 2,281 received partial allocations and none received a full allocation. Corsica had 34 areas with no allocation. The other 114 areas were overseas, with 86 full and one partial. The split uses cell centres after solving. The [replay output](docs/evidence/france-2026-12-23.json) records the traffic totals for each group.

The 5.8% is a share of traffic. It cannot tell you the percentage of French homes that can order service. The comparison changes both competing demand and the satellite and relay graph. It shows how sensitive a country estimate is to the boundary we draw.

The [recorded experiment](docs/evidence/france-2026-12-23.json) uses the October 2026 fleet propagated to December 23. That gap makes it useful for regression testing and unsuitable for reconstructing the real sky on that date. Subscriber locations, operator schedules and delivered speeds are unknown.

## Run locally

Use Node.js 22.22 or a compatible newer release and npm. The fleet and ground data ship with the repository. No API key is required.

```sh
npm ci
npm run dev
```

Open the URL printed by Vite, usually [localhost:5173](http://localhost:5173). To run the paired France experiment without a browser, use `npm run replay:france`. It prints both results, the UTC instant and a fleet fingerprint. After a fleet refresh it uses the new build time and reports `originalFleet: false`. Check out the same revision to reproduce a published result.

The bundled fleet dates from October 14, 2026. When the fleet is stale, the simulator opens at its build time and labels the clock **Replay**. Reset returns to the replay timeline. A satellite name then describes the simulated sky at that date.

## Three things to try

| Question                                  | Where to look                                                                           | What to read                                                                                                                                                                                                          |
| ----------------------------------------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Which satellites could reach me?          | Enter `37.8715, -122.2730` or search for Paris. Read **In view** on the place card.     | The count above 25° beside the count with a modeled gateway route. **Why?** shows where the others drop out.                                                                                                          |
| What happens when more people share them? | Open **Coverage**, choose France and **Run model**. Compare **People** and **Service**. | The traffic share weights each area by demand. The area count gives every cell one vote. Toggle neighbouring competition in **Model settings**.                                                                       |
| How stable is the connection?             | Read **Stability** on the place card. **Why? → Handovers & gaps** keeps the history.    | Handovers and gaps over the next 10 minutes. In this model density changes the share of demand met and how many satellites serve an area. It leaves the handover count to the sky, as the 3× local demand line shows. |

In a low-demand Arizona cell at `34.16973, -113.11857`, the original model switched satellites 29 times in ten minutes. Letting the scheduler remember a viable assignment reduced that to five with zero sampled gaps. The [recorded comparison](docs/EVIDENCE.md#2026-12-23--assignment-continuity) uses October 14 at 17:48:30 UTC and the Phoenix regional file. The [regression test](tests/forecast-run.test.ts) runs those exact inputs. A location search can use a different neighbourhood or time.

**World allocation** takes a separate snapshot. The coarse grid can cap throughput on its own, so the map omits a global service score. It uses a coarse population estimate and illustrative traffic from homes, offices, ships and aircraft. Country studies use more detailed population data for Brazil, France, Kenya, Rwanda, the UK and the US. The global and local estimates can disagree. [Read the map guide](docs/WORLD.md).

## Where this extends Puchol’s work

Mike Puchol’s [Modeling Starlink capacity](https://mikepuchol.com/modeling-starlink-capacity-843b2387f501) inspired this project. His 2022 article explains why beam placement and gateways matter. StarThread lets readers vary cross-border competition, route traffic over capacity-limited laser links and compare demand at different times. The [comparison](docs/MODEL.md#comparison-with-the-2022-article) describes the differences and unresolved discrepancies.

**Prediction remains an open problem.** In our historical US sold-out study, ranking by population alone scored 0.686 AUC. The best of three model scores reached 0.624. That study used older runs and did not compare predictive accuracy with Puchol’s simulator. See the [evidence log](docs/EVIDENCE.md) and [validation data notes](pipeline/validation/README.md).

## Under the hood

- [Orbit propagation](src/engine/orbital/) runs SGP4 in a worker. Three.js draws the globe, MapLibre supplies close-up maps, and [the sky](src/scene/sky.ts) follows simulation time. Amazon Leo has a separate orbital view.
- [Network allocation](src/engine/network/) links H3 demand to satellites, gateways and relays. Workers handle country runs and scenarios. The [Python pipeline](pipeline/README.md) supplies fixtures, data preparation and an independent allocation reference.
- [Engineering decisions](docs/decisions/), [engineering notes](docs/ENGINEERING_AUDIT.md), [roadmap](docs/ROADMAP.md) and [release checklist](docs/RELEASE.md) record what has been tested and what remains open.

For the full local checks, install uv and Python 3.12 and run `npm run check`. Browser checks and the dependency audit run separately. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Privacy and reuse

Decimal coordinates are parsed locally. When online search is enabled, Photon receives typed queries. Map tile requests can reveal the area viewed. Generated links retain known city centres only. Avoid putting private addresses in URLs.

Independent research project, unaffiliated with SpaceX, Starlink or Amazon. Code is [MIT licensed](LICENSE). Read the [data and attribution notes](docs/DATA.md) before reusing datasets or artwork.
