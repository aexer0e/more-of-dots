"""Compares the engine's label positions (Territory::update_centres) with the
installed core's territory_centres, and the territory grids they come from. The
engine places labels every CENTRE_EVERY updates (territory.rs, a second) where the
game places them on every change, so the frames after each move differ by design.

usage: python -I dev/parity/core-centres.py <replay.rep> [--frames N]
"""
import argparse, hashlib, json, subprocess, sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
oracle = __import__('core-oracle')  # noqa: E402
core = oracle.core

ap = argparse.ArgumentParser()
ap.add_argument('replay')
ap.add_argument('--frames', type=int)
args = ap.parse_args()
rep = oracle.load(args.replay)
frames, end = oracle.events(rep)
last = end if args.frames is None else min(end, args.frames)
world = oracle.build(args.replay)
proc = subprocess.Popen([oracle.ENGINE, args.replay, '--game-dir', oracle.GAME, '--max-frame', str(last), '-o', '-'], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
states = (json.loads(l) for l in proc.stdout)
next(states)
previous = None
regions_seen = None
checked = mismatched = region_diff = 0
first = None
for frame in range(last + 1):
    data = frames.get(frame)
    if data:
        world.unpack_data(data)
    e = next(states)
    ecore = json.loads(e['core']) if isinstance(e['core'], str) else e['core']
    snap = world.snapshot(10 ** 9)
    regions = snap['regions']
    if regions is not None and regions != regions_seen:
        regions_seen = regions
        gw, gh = snap['grid_size']
        n = len(snap['money'])
        prev = previous if previous is not None else [[0, 0]] * n
        previous = core.territory_centres(regions, gw, gh, n, prev)
        ours_hash = ecore.get('regions_sha256')
        if ours_hash != hashlib.sha256(regions).hexdigest():
            region_diff += 1
    if previous is not None and ecore.get('centres') is not None:
        mine = [None if c is None else [int(c[0] // 10), int(c[1] // 10)] for c in ecore['centres']]
        theirs = [list(c) for c in previous]
        checked += 1
        if [m for m in mine] != [t if m is not None else None for t, m in zip(theirs, mine)]:
            mismatched += 1
            if first is None:
                first = (frame, mine, theirs)
    _ = world.update()
proc.kill()
print(json.dumps({'frames': checked, 'centre_mismatch_frames': mismatched, 'region_hash_mismatch': region_diff, 'first': first}))
