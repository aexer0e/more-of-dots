"""Drives the installed game's simulation core (core.pyd, the Rust core the game
ships since 1.5.1) with a replay's commands, as a reference for engine/replay-sim.

  python -I dev/parity/core-oracle.py <replay.rep> [--frames N]

The setup (units, terrain, cities, industrial zones, capitals) comes from the
engine's first state frame and terrain export, so only the core's rules are under
test. core-compare.py and core-centres.py compare the engine with it. Windows only;
build the engine first (cargo build --release -p replay-sim). Set WOD_GAME_DIR if
the game is installed elsewhere.
"""
import argparse, gzip, json, os, shutil, subprocess, sys, tempfile, time

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
ENGINE = os.path.join(REPO, "engine", "target", "release", "replay-sim.exe")
GAME = os.environ.get("WOD_GAME_DIR", r"C:\Program Files (x86)\Steam\steamapps\common\War of Dots")

# Import a copy of core.pyd, so the game's folder is never on the module path.
_core_dir = tempfile.mkdtemp(prefix="wod-core-")
shutil.copy(os.path.join(GAME, "core.pyd"), os.path.join(_core_dir, "core.pyd"))
sys.path.insert(0, _core_dir)
import core  # noqa: E402

TERRAINS = ('plain', 'forest', 'sand', 'hill', 'snow', 'mud', 'river', 'mountain', 'bridge', 'city')
UNIT_NAMES = ['infantry', 'tank', 'motorised']
SPEED = [[0.50, 0.50, 0.30, 0.50, 0.40, 0.20, 0.10, 0.01, 0.50, 0.50],
         [0.30, 0.20, 0.30, 0.20, 0.24, 0.10, 0.08, 0.01, 0.30, 0.30],
         [0.75, 0.75, 0.75, 0.75, 0.60, 0.30, 0.15, 0.01, 0.75, 0.75]]
DAMAGE = [[0.08, 0.08, 0.08, 0.08, 0.06, 0.04, 0.02, 0.00, 0.08, 0.08],
          [0.16, 0.08, 0.16, 0.16, 0.12, 0.08, 0.02, 0.00, 0.16, 0.16],
          [0.08, 0.08, 0.08, 0.08, 0.06, 0.04, 0.02, 0.00, 0.08, 0.08]]
SHIP_SPEED = [0.5, 0.3, 0.5]
SHIP_LAND = [0.04, 0.16, 0.04]
SHIP_SEA = [0.3, 0.1, 0.3]
MAX_HEALTH = [100.0, 200.0, 100.0]
HEAL = [1.0, 1.2, 1.0]
PRICE = [200, 400, 400]
MATCHUP = [[1.0, 1.0, 1.5], [1.0, 1.0, 2.0], [3.0, 1.5, 3.0]]


def load(path):
    data = open(path, 'rb').read()
    return json.loads(gzip.decompress(data) if data[:2] == b'\x1f\x8b' else data)


def events(rep):
    """The replay's commands by frame, as the core takes them since 1.5.3
    ({"orders": [...], "production": [...]}), and its last frame. Earlier replays
    are converted."""
    frames, end = {}, rep.get('end')
    for key, entry in rep.items():
        if not key.isdigit() or not isinstance(entry, dict):
            continue
        if 'content' in entry:
            frames[int(key)] = entry['content']
            if entry.get('type') == 'match_over' and 'end' not in rep:
                end = max(end or 0, int(key))
            continue
        orders, production = [], []
        for name, value in entry.items():
            if name.isdigit():
                orders.append({'index': int(name), 'path': value})
            elif name.startswith('production'):
                production.append({('production_zone' if k == 'zone' else k): v for k, v in value.items()})
        frames[int(key)] = {**({'orders': orders} if orders else {}), **({'production': production} if production else {})}
    return frames, int(end if end is not None else max(frames, default=0))


def engine_setup(path):
    terrain_path = os.path.join(tempfile.gettempdir(), 'oracle-terrain-%d.bin' % os.getpid())
    proc = subprocess.run([ENGINE, path, '--max-frame', '0', '--game-dir', GAME, '--export-terrain', terrain_path, '-o', '-'],
                          capture_output=True, check=True)
    lines = [json.loads(l) for l in proc.stdout.splitlines() if l.strip()]
    static = lines[0]
    state = next(l for l in lines if l.get('kind') == 'state')
    terrain = open(terrain_path, 'rb').read()
    os.remove(terrain_path)
    return static, state, terrain


def build(path):
    static, state, terrain = engine_setup(path)
    w, h = static['static_core']['map_size']
    dots = json.loads(state['dots']) if isinstance(state['dots'], str) else state['dots']
    core_state = json.loads(state['core']) if isinstance(state['core'], str) else state['core']
    econ = core_state['economy']['fields']
    ncolors = len(econ['industrial_zone'])
    # terrain_ids is row-major (y * w + x); the core takes the game's x-major array padded by 32.
    pad = 32
    tw, th = w + 2 * pad, h + 2 * pad
    out = bytearray(tw * th)
    for x in range(tw):
        sx = min(max(x - pad, 0), w - 1)
        base = x * th
        for y in range(th):
            sy = min(max(y - pad, 0), h - 1)
            out[base + y] = terrain[sy * w + sx]
    units = [(d['color'], UNIT_NAMES.index(d['type']), float(d['position'][0]), float(d['position'][1]), float(d['max_health'])) for d in dots]
    cities = [tuple(map(float, c)) for c in static['static_core']['city_positions']]
    zone = econ['industrial_zone']
    city_color = [c['color'] for c in core_state['cities']]  # -1: no side's
    capitals = [int(cap['index']) if 'index' in cap else cities.index(tuple(map(float, cap['position']))) for cap in core_state['capitals']]
    money = [int(m) for m in econ.get('zrtyz', [0] * ncolors)]
    # King of the Mountain (1.5.4): the side that holds the hill long enough wins.
    hill = core_state.get('hill')
    goals = {'objectives': hill['cities'], 'score_target': hill['target'], 'city_victory': False} if hill else {}
    world = core.SimWorld(units, ncolors, float(w), float(h), bytes(out), tw, th, UNIT_NAMES,
                          SPEED, SHIP_SPEED, DAMAGE, SHIP_LAND, SHIP_SEA, MAX_HEALTH, [1.0, 1.0, 1.0] if static['replay']['mode'] == 'experiment' else HEAL, PRICE, MATCHUP,
                          cities, city_color, capitals, money, zone, **goals)
    return world


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('replay')
    ap.add_argument('--frames', type=int)
    ap.add_argument('--every', type=int, default=1)
    ap.add_argument('--out')
    ap.add_argument('--keys', action='store_true')
    args = ap.parse_args()
    rep = load(args.replay)
    world = build(args.replay)
    frames, end = events(rep)
    last = end if args.frames is None else min(end, args.frames)
    out = open(args.out, 'w') if args.out else None
    t0 = time.time()
    winner_at = None
    for frame in range(last + 1):
        data = frames.get(frame)
        if data:
            world.unpack_data(data)
        snap = world.snapshot(10 ** 9)
        if frame == 0 and args.keys:
            print({k: (type(v).__name__, (v[:3] if isinstance(v, list) else v)) for k, v in snap.items()})
        if out and frame % args.every == 0:
            out.write(json.dumps({'frame': frame, 'snap': snap}) + '\n')
        winner = world.update()[2]
        if winner is not None and winner_at is None:
            winner_at = (frame, winner)
    print(json.dumps({'end': end, 'result': rep.get('result', frames.get(end, {}).get('result')), 'winner_at': winner_at, 'seconds': round(time.time() - t0, 1)}))


if __name__ == '__main__':
    main()
