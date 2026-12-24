# StarThread data pipeline

The browser reads built files from [public/data](../public/data/). You can run the frontend or the France experiment without rebuilding them. Use Python 3.12 and uv for data work. Run these commands from this directory.

```sh
uv sync --locked
uv run --locked pytest -q
uv run --locked ruff check .
uv run --locked ruff format --check .
```

## Inputs and outputs

| Task              | Entry points                                                                                                                                                                      | Result                                                          |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Orbit inputs      | [Fetch](starthread_pipeline/fetch_gp.py), [merge](starthread_pipeline/merge.py), [validate](starthread_pipeline/validate.py), [pack](starthread_pipeline/pack.py)                 | Binary fleet and metadata with source counts and timestamps     |
| Country demand    | [GHSL](starthread_pipeline/ghsl.py), [countries](starthread_pipeline/countries.py), [towns](starthread_pipeline/towns.py)                                                         | Populated cells, surrounding demand and town-scale display data |
| Global proxy      | [World builder](starthread_pipeline/world.py)                                                                                                                                     | R5 shards, country fragments and R3 totals                      |
| Ground network    | [OSM](starthread_pipeline/ground.py), [FCC](starthread_pipeline/ground_fcc.py), [regulators](starthread_pipeline/ground_regulators.py), [peering](starthread_pipeline/peering.py) | Separate attributed source files                                |
| Scientific checks | [Orbit fixtures](starthread_pipeline/reference_orbits.py), [allocation reference](starthread_pipeline/alloc/reference.py), [sold-out study](validation/README.md)                 | Geometry comparisons, allocation bounds and historical scores   |

## Check a frozen scenario

```sh
uv run --locked python -m starthread_pipeline.alloc.compare scenarios/paris.json --time-limit 10
```

Read the objective, bound and solver status together. A time limit can leave a feasible solution without an optimality proof. Historical scenarios contain their own inputs and can differ from the current app. Keep them unchanged during verification.

## Refresh data deliberately

The [fleet workflow](../.github/workflows/fleet.yml) documents the production sequence. The fetcher requests GP and SupGP once each. Allow at least two hours between requests per endpoint. Stop on failure. Use a new output directory for a manual review and inspect the merge counts before replacing a good fleet.

```sh
uv run --locked python -m starthread_pipeline.fetch_gp --out ../raw
uv run --locked python -m starthread_pipeline.build_fleet ../raw ../raw/review
```

Raw inputs are excluded from Git. Some historical data builders need external archives or optional tools beyond the test environment. For the global build, place the Natural Earth ZIP at `../raw/naturalearth/ne_10m_admin_0_countries.zip` and the NASA image at `../raw/nasa/BlackMarble_2016_3km.jpg`. Running `uv run --locked python -m starthread_pipeline.world` rewrites the world files. Review the diff and rerun the population conservation tests.

See [data notes](../docs/DATA.md) before redistributing any regenerated files.
