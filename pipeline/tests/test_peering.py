"""peering: PeeringDB records -> facilities and exchanges. Expected values computed by hand from the inline records."""

from starthread_pipeline.peering import build

NET = {
    "asn": 14593,
    "name": "SpaceX Starlink",
    "netfac_set": [{"fac_id": 10}, {"fac_id": 11}],
    "netixlan_set": [
        {"ix_id": 1, "speed": 100000, "status": "ok"},
        {"ix_id": 1, "speed": 100000, "status": "ok"},
        {"ix_id": 2, "speed": 10000, "status": "ok"},
        {"ix_id": 3, "speed": 10000, "status": "deleted"},
    ],
}
FACS = [
    {
        "id": 10,
        "name": "Equinix SV1",
        "org_name": "Equinix, Inc.",
        "address1": "11 Great Oaks Blvd",
        "city": "San Jose",
        "country": "US",
        "latitude": 37.2422,
        "longitude": -121.7826,
    },
    {"id": 11, "name": "No Coordinates", "city": "Nowhere", "country": "US", "latitude": None, "longitude": None},
]
IXS = [
    {
        "id": 1,
        "name": "SFMIX",
        "name_long": "San Francisco Metropolitan Internet Exchange",
        "city": "San Francisco",
        "country": "US",
    },
    {"id": 2, "name": "Equinix San Jose", "city": "San Jose", "country": "US"},
    {"id": 3, "name": "Gone IX", "city": "San Jose", "country": "US"},
]


def test_facilities_keep_coordinates_and_exchanges_sum_their_ports():
    d = build(NET, FACS, IXS, "2026-10-15T00:00:00+00:00")
    assert d["network"] == {"asn": 14593, "name": "SpaceX Starlink", "facilities": 1, "exchanges": 2}
    assert d["facilities"] == [
        {
            "id": "fac-10",
            "name": "Equinix SV1",
            "operator": "Equinix, Inc.",
            "address": "11 Great Oaks Blvd, San Jose, US",
            "city": "San Jose",
            "country": "US",
            "lat": 37.2422,
            "lon": -121.7826,
        }
    ]
    sf = next(x for x in d["exchanges"] if x["name"] == "SFMIX")
    assert (sf["ports"], sf["speedGbps"], sf["longName"]) == (2, 200.0, "San Francisco Metropolitan Internet Exchange")
    sj = next(x for x in d["exchanges"] if x["name"] == "Equinix San Jose")
    assert (sj["ports"], sj["speedGbps"]) == (1, 10.0)
    assert all(x["name"] != "Gone IX" for x in d["exchanges"])  # a deleted port is not a presence
