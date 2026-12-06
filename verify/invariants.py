#!/usr/bin/env python3
"""
Formal verification of core domain invariants for iynk (utd) using Z3.

Each invariant models the exact production logic from the repository and checks
UNSAT on the negation of the invariant (proving it holds for ALL inputs in the
modeled domain), or prints a concrete counterexample if violated.

Run with:
    /Users/amar/Codes/ak/_overhaul/.venv/bin/python verify/invariants.py
"""

import sys
from z3 import (
    And,
    BitVec,
    BitVecVal,
    Bool,
    If,
    Int,
    Not,
    Or,
    Real,
    RealVal,
    Solver,
    unsat,
)


def prove(name: str, solver: Solver) -> bool:
    res = solver.check()
    if res == unsat:
        print(f"  [PROVED (UNSAT)] {name}")
        return True
    print(f"  [COUNTEREXAMPLE ({res})] {name}")
    print(f"    model: {solver.model()}")
    return False


def inv1_drone_hover_thrust_duality() -> bool:
    """src/lib/drone/calc.ts: For all valid multirotor builds, tw > 0, hoverThr^2 * tw == 1,
    and (tw < 1) <=> (hoverThr > 1)."""
    s = Solver()
    n = Int("n")
    cells = Int("cells")
    kv, k, pf, auw, hover_thr = Real("kv"), Real("k"), Real("pf"), Real("auw"), Real("hoverThr")

    s.add(n >= 1, cells >= 1, kv > 0, k > 0, pf > 0, auw > 0, hover_thr > 0)
    V = cells * RealVal("3.7")
    krpm = (kv * V) / 1000
    thrust = k * pf * krpm * krpm
    tw = (n * thrust) / auw
    # hoverThr = sqrt(auw / (n * thrust))  <=>  hoverThr > 0 and hoverThr^2 = auw / (n * thrust)
    s.add(hover_thr * hover_thr * (n * thrust) == auw)

    prop = And(
        tw > 0,
        hover_thr * hover_thr * tw == 1,
        (tw < 1) == (hover_thr > 1),
    )
    s.add(Not(prop))
    return prove("1. drone/calc: multirotor hover-thrust duality (hoverThr^2 * tw == 1 and tw < 1 <=> hoverThr > 1)", s)


def inv2_drone_cost_conservation_monotonicity() -> bool:
    """src/lib/drone/calc.ts: Cost conservation (total == electrical + mechanical) and strict
    monotonicity in part prices."""
    s = Solver()
    n = Int("n")
    m_price, b_price, pr_price, fixed_e, fixed_m, delta = (
        Real("m_price"), Real("b_price"), Real("pr_price"),
        Real("fixed_e"), Real("fixed_m"), Real("delta"),
    )
    prop_each = Bool("prop_each")

    s.add(n >= 1, m_price >= 0, b_price >= 0, pr_price >= 0, fixed_e >= 0, fixed_m >= 0, delta > 0)
    prop_units = If(prop_each, n, (n + 1) / 2)  # integer ceil(n/2)
    elec = n * m_price + b_price + fixed_e
    mech = pr_price * prop_units + fixed_m
    total = elec + mech

    # Bump motor price by delta > 0
    elec2 = n * (m_price + delta) + b_price + fixed_e
    total2 = elec2 + mech

    prop = And(total == elec + mech, total >= 0, total2 > total)
    s.add(Not(prop))
    return prove("2. drone/calc: cost conservation and strict price monotonicity", s)


def inv3_drone_design_check_exclusions() -> bool:
    """src/lib/drone/calc.ts: verdicts() never mixes 'ok' with 'over'/'weak', and
    designChecks() enforces mutual exclusion of cannot-hover vs weak and cannot-hover vs hover-high."""
    s = Solver()
    over = Bool("over")
    hovers = Bool("hovers")
    tw, min_tw, hover_thr, hover_limit = Real("tw"), Real("minTW"), Real("hoverThr"), Real("hoverLimit")
    s.add(tw > 0, min_tw > 0, hover_thr > 0, hover_limit > 0)

    weak = tw < min_tw
    v_over = over
    v_weak = weak
    v_ok = And(Not(v_over), Not(v_weak))

    # designChecks() logic:
    c_cannot_hover = And(hovers, tw < 1)
    c_weak = And(Not(c_cannot_hover), weak)
    c_hover_high = And(hovers, tw >= 1, hover_thr > hover_limit)

    prop = And(
        # 'ok' only alone
        Not(And(v_ok, Or(v_over, v_weak))),
        # at least one verdict always present
        Or(v_ok, v_over, v_weak),
        # cannot-hover and weak are mutually exclusive
        Not(And(c_cannot_hover, c_weak)),
        # cannot-hover and hover-high are mutually exclusive
        Not(And(c_cannot_hover, c_hover_high)),
    )
    s.add(Not(prop))
    return prove("3. drone/calc: verdict soundness and designChecks mutual exclusions", s)


def inv4_lapcheck_physical_bounds() -> bool:
    """spacetime/src/lapcheck.ts: Any accepted lap obeys the physical floor, time-log
    consistency, positive physics step count (when floor >= 100ms), and arming requirement."""
    s = Solver()
    floor = Int("floor")
    time_ms = Int("timeMs")
    time_s = Real("time")
    steps = Int("steps")
    step0, step1 = Int("step0"), Int("step1")
    armed = Bool("armed")

    # Domain: all floors in lap-floors.json are >= 100 ms
    s.add(floor >= 100)

    # Exact checkLap acceptance predicate
    accepted = And(
        time_ms >= floor,
        time_s * 1000 - time_ms <= 2,
        time_ms - time_s * 1000 <= 2,
        steps * 10 >= time_ms - 20,
        0 <= step0,
        step0 <= step1,
        step1 <= steps,
        armed,
    )

    # Invariant: accepted => timeMs >= floor, steps >= 8 (strictly > 0), time_s > 0, armed
    prop = If(
        accepted,
        And(time_ms >= floor, steps >= 8, time_s > 0, armed, step0 <= step1),
        True,
    )
    s.add(Not(prop))
    return prove("4. spacetime/lapcheck: accepted laps satisfy physical floor, positive steps, and monotonic armed log", s)


def inv5_flight_gate_one_way_and_safe_interp() -> bool:
    """src/lib/flight/world.ts: throughGate() never divides by zero, produces interpolation
    k in (0, 1], and is strictly one-way (a->b and b->a cannot both pass)."""
    s = Solver()
    da, db = Real("da"), Real("db")

    cross_ab = And(da < 0, db >= 0)
    cross_ba = And(db < 0, da >= 0)

    # Whenever cross_ab holds: da - db < 0 (nonzero), 0 < da / (da - db) <= 1, and not cross_ba
    k = da / (da - db)
    prop = And(
        Not(And(cross_ab, cross_ba)),
        If(cross_ab, And(da - db < 0, k > 0, k <= 1), True),
    )
    s.add(Not(prop))
    return prove("5. flight/world: throughGate() is strictly one-way, division-safe, and k in (0, 1]", s)


def inv6_solana_split_pot_conservation() -> bool:
    """src/lib/solana/race.ts: splitPot(pot, finishers) conserves total lamports exactly,
    produces non-negative payouts, and preserves podium ranking (1st >= 2nd >= 3rd) for all pot >= 0."""
    all_ok = True
    for finishers, weights in [(1, [50]), (2, [50, 30]), (3, [50, 30, 20])]:
        s = Solver()
        pot = Int("pot")
        s.add(pot >= 0)
        total_w = sum(weights)
        outs = [Int(f"out_{i}") for i in range(finishers)]
        for i in range(1, finishers):
            s.add(outs[i] == (pot * weights[i]) / total_w)  # Z3 integer floor div for pot >= 0
        s.add(outs[0] == pot - sum(outs[1:]))

        conds = [sum(outs) == pot]
        for o in outs:
            conds.append(o >= 0)
        for i in range(finishers - 1):
            conds.append(outs[i] >= outs[i + 1])

        s.add(Not(And(*conds)))
        ok = prove(f"6.{finishers}. solana/race: splitPot(pot, {finishers}) conserves lamports and preserves ranking", s)
        all_ok = all_ok and ok
    return all_ok


def inv7_token_bucket_bounds() -> bool:
    """spacetime/src/util.ts: take() preserves 0 <= tokens <= capacity on both accept and reject."""
    s = Solver()
    tokens, capacity, elapsed, per_sec, cost = (
        Real("tokens"), Real("capacity"), Real("elapsed"), Real("perSec"), Real("cost")
    )
    s.add(capacity >= 0, tokens >= 0, tokens <= capacity, elapsed >= 0, per_sec >= 0, cost >= 0)

    refilled = If(tokens + elapsed * per_sec > capacity, capacity, tokens + elapsed * per_sec)
    accepted = refilled >= cost
    next_tokens = If(accepted, refilled - cost, tokens)

    prop = And(
        refilled >= 0,
        refilled <= capacity,
        next_tokens >= 0,
        next_tokens <= capacity,
        If(accepted, next_tokens <= refilled, next_tokens == tokens),
    )
    s.add(Not(prop))
    return prove("7. spacetime/util: token bucket take() preserves 0 <= tokens <= capacity", s)


def inv8_verilog_bit_slice_preservation() -> bool:
    """src/lib/interp/verilog/sim.ts: Bit-slice write (s & ~mk) | ((v << lo) & mk) updates
    bits [lo, lo+w-1] and leaves all bits outside that range untouched (32-bit exact)."""
    all_ok = True
    # Check across representative slice widths and offsets using 32-bit bitvectors
    s = Solver()
    sig = BitVec("sig", 32)
    val = BitVec("val", 32)
    w = BitVec("w", 32)
    lo = BitVec("lo", 32)

    # Valid slice: 1 <= w <= 31, lo >= 0, lo + w <= 32
    s.add(w >= 1, w <= 31, lo >= 0, lo + w <= 32)
    wm = (BitVecVal(1, 32) << w) - BitVecVal(1, 32)
    mk = wm << lo
    nv = (sig & ~mk) | ((val << lo) & mk)

    # 1. All bits outside mk are preserved: (nv & ~mk) == (sig & ~mk)
    # 2. All bits inside mk equal (val << lo) & mk: (nv & mk) == ((val << lo) & mk)
    prop = And((nv & ~mk) == (sig & ~mk), (nv & mk) == ((val << lo) & mk))
    s.add(Not(prop))
    all_ok = prove("8. verilog/sim: bit-slice write preserves all unaffected bits and writes exact slice", s)
    return all_ok


def main() -> int:
    print("Running Z3 formal invariant proofs for utd (iynk)...")
    checks = [
        inv1_drone_hover_thrust_duality,
        inv2_drone_cost_conservation_monotonicity,
        inv3_drone_design_check_exclusions,
        inv4_lapcheck_physical_bounds,
        inv5_flight_gate_one_way_and_safe_interp,
        inv6_solana_split_pot_conservation,
        inv7_token_bucket_bounds,
        inv8_verilog_bit_slice_preservation,
    ]
    results = [fn() for fn in checks]
    passed = sum(1 for r in results if r)
    print(f"\nSummary: {passed}/{len(results)} invariant groups proved (UNSAT on negation).")
    return 0 if all(results) else 1


if __name__ == "__main__":
    sys.exit(main())
