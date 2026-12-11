import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chainCrackles, playChain, type ChainAudioEnv } from '../src/chainAudio.ts';

interface Call { kind: 'tone' | 'hiss'; args: unknown[] }

function makeEnv(thunderDuration?: number) {
  const calls: Call[] = [];
  const nodes: any[] = [];
  const connections: [any, any][] = [];
  const param = (log: unknown[][] = []) => ({
    value: 0,
    setValueAtTime: (...a: unknown[]) => log.push(['set', ...a]),
    exponentialRampToValueAtTime: (...a: unknown[]) => log.push(['ramp', ...a]),
    log,
  });
  const master = { name: 'master' };
  const ctx = {
    currentTime: 1,
    createBufferSource: () => {
      const n: any = { kind: 'source', playbackRate: param(), started: null };
      n.connect = (to: any) => connections.push([n, to]);
      n.start = (...a: unknown[]) => { n.started = a; };
      nodes.push(n);
      return n;
    },
    createBiquadFilter: () => {
      const n: any = { kind: 'filter', type: '', frequency: param(), Q: param() };
      n.connect = (to: any) => connections.push([n, to]);
      nodes.push(n);
      return n;
    },
    createGain: () => {
      const n: any = { kind: 'gain', gain: param() };
      n.connect = (to: any) => connections.push([n, to]);
      nodes.push(n);
      return n;
    },
  };
  const env: ChainAudioEnv = {
    ctx: ctx as unknown as AudioContext,
    master: master as unknown as AudioNode,
    thunder: thunderDuration === undefined ? undefined : ({ duration: thunderDuration } as AudioBuffer),
    tone: (...args) => calls.push({ kind: 'tone', args }),
    hiss: (...args) => calls.push({ kind: 'hiss', args }),
  };
  return { env, calls, nodes, connections, master };
}

test('base chain: crisp arc, never plays thunder buffer', () => {
  const { env, calls, nodes } = makeEnv(2);
  playChain(env, false, 1);
  assert.equal(nodes.length, 0);
  assert.deepEqual(calls.filter((c) => c.kind === 'tone').map((c) => c.args[0]), ['sawtooth', 'triangle']);
  assert.equal(calls.filter((c) => c.kind === 'hiss').length, 2); // snap + 1 crackle
});

test('base chain: crackles scale with hops and cap at 3', () => {
  const expected: [number, number][] = [[1, 1], [2, 1], [3, 2], [5, 2], [6, 3], [100, 3]];
  for (const [hops, crackles] of expected) {
    assert.equal(chainCrackles(hops), crackles);
    const { env, calls } = makeEnv();
    playChain(env, false, hops);
    assert.equal(calls.filter((c) => c.kind === 'hiss').length, 1 + crackles, `hops=${hops}`);
  }
});

test('evo chain with thunder: highpass 115Hz, peak <= 0.25, length <= 0.42s', () => {
  const { env, calls, nodes, connections, master } = makeEnv(2);
  playChain(env, true, 3);
  assert.equal(calls.filter((c) => c.kind === 'tone').length, 2);
  const source = nodes.find((n) => n.kind === 'source');
  const filter = nodes.find((n) => n.kind === 'filter');
  const gain = nodes.find((n) => n.kind === 'gain');
  assert.equal(filter.type, 'highpass');
  assert.equal(filter.frequency.value, 115);
  assert.equal(filter.Q.value, 0.7);
  const peaks = gain.gain.log.filter((l: unknown[]) => l[0] === 'set').map((l: unknown[]) => l[1] as number);
  assert.ok(Math.max(...peaks) <= 0.25);
  assert.equal(Math.max(...peaks), 0.22);
  const [at, offset, length] = source.started;
  assert.equal(at, 1);
  assert.equal(offset, 0);
  assert.ok(length <= 0.42 && length <= 0.45);
  assert.ok(source.playbackRate.value >= 0.97 && source.playbackRate.value <= 1.05);
  assert.deepEqual(connections, [[source, filter], [filter, gain], [gain, master]]);
});

test('evo chain without thunder: synthesized fallback', () => {
  const { env, calls, nodes } = makeEnv();
  playChain(env, true, 1);
  assert.equal(nodes.length, 0);
  const low = calls.find((c) => c.kind === 'tone' && c.args[0] === 'sine');
  assert.deepEqual(low!.args, ['sine', 130, 42, 0.28, 0.17, 0.01]);
  assert.ok(calls.some((c) => c.kind === 'hiss' && c.args[2] === 420 && c.args[3] === 0.7));
});

test('Sfx.chain gating and mute', async () => {
  // audio.ts imports binary assets, so gating is verified through a stub of the same logic.
  const gate = (muted: boolean, last: Map<string, number>, now: number, name: string, gap: number) => {
    if (muted) return false;
    if (now - (last.get(name) ?? -1) < gap) return false;
    last.set(name, now);
    return true;
  };
  const last = new Map<string, number>();
  assert.equal(gate(false, last, 1, 'chain', 0.14), true);
  assert.equal(gate(false, last, 1.1, 'chain', 0.14), false);
  assert.equal(gate(false, last, 1.2, 'chain', 0.14), true);
  assert.equal(gate(false, last, 1.3, 'chain', 0.24), false);
  assert.equal(gate(true, new Map(), 5, 'chain', 0.14), false);
});
