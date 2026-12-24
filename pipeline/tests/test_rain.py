import numpy as np

from starthread_pipeline import rain


def test_grid_covers_the_service_latitudes_at_one_degree():
    lat, lon = rain.grid()
    assert lat[0] == rain.LAT0 + 0.5 and lat[-1] == rain.LAT1 - 0.5
    assert len(lon) == 360 and lon[0] == -179.5


def test_quantize_rounds_to_quarter_db_and_caps():
    q = rain.quantize(np.array([0.0, 0.13, 1.0, np.nan, 100.0]))
    assert q.tolist() == [0, 1, 4, 0, 255]
