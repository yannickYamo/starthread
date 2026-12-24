"""Allocation engine: the network-flow formulation of docs/decisions/ADR-005.

One formulation, three solvers sharing it: a greedy heuristic (mirrors the browser
baseline), a demand-aware local search (mirrors the browser default), and an OR-Tools
MIP reference. All in normalized capacity units.
"""

from .greedy import solve_greedy
from .model import Allocation, Problem, check_conservation
from .reference import solve_reference

__all__ = ["Allocation", "Problem", "check_conservation", "solve_greedy", "solve_reference"]
