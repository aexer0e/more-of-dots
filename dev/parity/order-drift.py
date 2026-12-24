"""Finds where the engine parts from the recorded game, from the replay alone.

  python -I dev/parity/order-drift.py <replay.rep> [--frames N] [--tol PX] [--engine PATH]

An order's first point is the unit's position in the issuing player's game, a few
frames before the order was recorded. Each order is compared with the engine's
position of its unit over the 60 frames before; in replays the engine plays
exactly, every order lies within 1.5 pixels. Prints the orders further off than
--tol (default 3), grouped by side, and the first of them. Orders to units the
engine has lost count as off. Build the engine first (cargo build --release -p
replay-sim). Set WOD_GAME_DIR if the game is installed elsewhere.
"""
import argparse, collections, gzip, json, math, os, subprocess

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
GAME = os.environ.get("WOD_GAME_DIR", r"C:\Program Files (x86)\Steam\steamapps\common\War of Dots")
LAG = 60

ap = argparse.ArgumentParser()
ap.add_argument("replay")
ap.add_argument("--frames", type=int)
ap.add_argument("--tol", type=float, default=3.0)
ap.add_argument("--show", type=int, default=20)
ap.add_argument("--engine", default=os.path.join(REPO, "engine", "target", "release", "replay-sim.exe"))
args = ap.parse_args()

data = open(args.replay, "rb").read()
root = json.loads(gzip.decompress(data) if data[:2] == b"\x1f\x8b" else data)
over = [int(key) for key, entry in root.items() if key.isdigit() and isinstance(entry, dict) and entry.get("type") == "match_over"]
end = int(root.get("end", max(over, default=0)))
if args.frames is not None:
    end = min(end, args.frames)
orders = collections.defaultdict(list)
for key, entry in root.items():
    if key.isdigit() and int(key) <= end:
        if "content" in entry:  # since 1.5.3
            for order in entry["content"].get("orders", ()):
                if order["path"]:
                    orders[int(key)].append((order["index"], order["path"][0]))
            continue
        for unit, points in entry.items():
            if unit.isdigit() and points:
                orders[int(key)].append((int(unit), points[0]))

proc = subprocess.Popen([args.engine, args.replay, "--game-dir", GAME, "--max-frame", str(end), "-o", "-"],
                        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
recent = collections.deque(maxlen=LAG)  # (frame, {id: (side, position)})
off, total = [], 0
for line in proc.stdout:
    state = json.loads(line)
    if state.get("kind") != "state":
        continue
    dots = json.loads(state["dots"]) if isinstance(state["dots"], str) else state["dots"]
    recent.append((state["frame"], {d["id"]: (d["color"], d["position"]) for d in dots}))
    for unit, point in orders.get(state["frame"], ()):
        total += 1
        seen = [units[unit] for _, units in recent if unit in units]
        best = min((math.dist(point, position) for _, position in seen), default=None)
        if best is None or best > args.tol:
            off.append((state["frame"], unit, seen[-1][0] if seen else None, best))

by_side = collections.Counter(side for _, _, side, _ in off)
print(json.dumps({"orders": total, "off": len(off), "off_by_side": {str(k): v for k, v in sorted(by_side.items(), key=lambda kv: str(kv[0]))}}))
for frame, unit, side, best in off[: args.show]:
    print(f"frame {frame} unit {unit} side {side} " + ("lost by the engine" if best is None else f"{best:.1f} px off"))
