"""Compares the engine with the installed core (core-oracle.py), frame by frame.

usage: python -I dev/parity/core-compare.py <replay.rep> [--frames N] [--every K] [--tol T] [--engine PATH]
Prints the first frame where positions, health or morale differ, and winner frames.
"""
import argparse, json, subprocess, sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
oracle = __import__('core-oracle')  # noqa: E402

ap = argparse.ArgumentParser()
ap.add_argument('replay')
ap.add_argument('--frames', type=int)
ap.add_argument('--every', type=int, default=1)
ap.add_argument('--start', type=int, default=0, help='compare only from this frame on')
ap.add_argument('--tol', type=float, default=1e-9)
ap.add_argument('--engine', default=oracle.ENGINE)
ap.add_argument('--show', type=int, default=6)
args = ap.parse_args()

rep = oracle.load(args.replay)
frames, end = oracle.events(rep)
last = end if args.frames is None else min(end, args.frames)
oracle.ENGINE = args.engine
world = oracle.build(args.replay)
cmd = [args.engine, args.replay, '--game-dir', oracle.GAME, '--max-frame', str(last), '--sample-every', str(args.every), '--sample-from', str(args.start), '-o', '-']
proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
ours = {}


def engine_frames():
    for line in proc.stdout:
        d = json.loads(line)
        if d.get('kind') != 'state':
            continue
        yield d


it = engine_frames()
our_winner = None
core_winner = None
first_diff = None
for frame in range(last + 1):
    data = frames.get(frame)
    if data:
        world.unpack_data(data)
    sampled = frame % args.every == 0 and (frame == 0 or frame >= args.start)
    if sampled:
        e = next(it)
        assert e['frame'] == frame, (e['frame'], frame)
        ecore = json.loads(e['core']) if isinstance(e['core'], str) else e['core']
        if ecore.get('winner') is not None and our_winner is None:
            our_winner = (frame, ecore['winner'])
    if first_diff is None and sampled:
        snap = world.snapshot(10 ** 9)
        dots = json.loads(e['dots']) if isinstance(e['dots'], str) else e['dots']
        mine = {d['id']: d for d in dots}
        diffs = []
        alive = snap['alive']
        if len(alive) != len(mine):
            diffs.append(('alive count', len(alive), len(mine)))
        for k, idx in enumerate(alive):
            d = mine.get(idx)
            if d is None:
                diffs.append(('missing in engine', idx))
                continue
            px, py = snap['position'][2 * k], snap['position'][2 * k + 1]
            if abs(px - d['position'][0]) > args.tol or abs(py - d['position'][1]) > args.tol:
                diffs.append(('pos', idx, (px, py), tuple(d['position'])))
            if abs(snap['health'][k] - d['health']) > args.tol:
                diffs.append(('health', idx, snap['health'][k], d['health']))
            if abs(snap['morale'][k] - d['morale']) > args.tol:
                diffs.append(('morale', idx, snap['morale'][k], d['morale']))
        if snap['money'] != list(ecore['economy']['fields']['zrtyz']):
            diffs.append(('money', snap['money'], ecore['economy']['fields']['zrtyz']))
        hill = ecore.get('hill')
        if hill:
            score = [before + hill['holders'].count(side) * (frame - hill['since']) for side, before in enumerate(hill['before'])]
            if snap['score'] != score:
                diffs.append(('score', snap['score'], score))
        if diffs:
            first_diff = frame
            print('first difference at frame', frame, '(engine state is before this frame\'s update)')
            for d in diffs[:args.show]:
                print('  ', d)
    winner = world.update()[2]
    if winner is not None and core_winner is None:
        core_winner = (frame + 1, winner)
proc.kill()
print(json.dumps({'end': end, 'core_winner': core_winner, 'engine_winner': our_winner, 'first_diff': first_diff}))
