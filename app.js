import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  View, Text, Pressable, Animated, Easing, StyleSheet, StatusBar, Platform,
  Vibration, BackHandler, useWindowDimensions, ScrollView, ActivityIndicator,
} from 'react-native';
import Svg, { Defs, LinearGradient, Stop, Rect, Line, Circle, Polyline } from 'react-native-svg';

/* =====================================================================
   Game engine (your rules, inlined). Changes: no browser global, and
   bestMove uses iterative deepening with a time budget so the "clever"
   level never freezes a phone.
   ===================================================================== */
const E = (() => {
  const LINES = [
    [0, 2, 8, 14, 19], [0, 3, 9, 15, 20], [0, 4, 10, 16, 21], [0, 5, 11, 17, 22],
    [1, 2, 3, 4, 5, 6], [7, 8, 9, 10, 11, 12], [13, 14, 15, 16, 17, 18], [19, 20, 21, 22],
    [1, 7, 13], [6, 12, 18],
  ];
  const N = 23, GOATS = 15, TIGER_START = [0, 3, 4];
  const STEPS = Array.from({ length: N }, () => []);
  const JUMPS = Array.from({ length: N }, () => []); // [over, to]
  for (const l of LINES) {
    for (let i = 0; i < l.length; i++) {
      if (i + 1 < l.length) { STEPS[l[i]].push(l[i + 1]); STEPS[l[i + 1]].push(l[i]); }
      if (i + 2 < l.length) { JUMPS[l[i]].push([l[i + 1], l[i + 2]]); JUMPS[l[i + 2]].push([l[i + 1], l[i]]); }
    }
  }
  function newGame(target) {
    const pos = new Array(N).fill(0);
    for (const t of TIGER_START) pos[t] = 2;
    return { pos, toPlace: GOATS, eaten: 0, turn: 'G', target: target || 5, quiet: 0, ply: 0 };
  }
  const QUIET_LIMIT = 60;
  function tigerMoves(s) {
    const out = [];
    for (let i = 0; i < N; i++) if (s.pos[i] === 2) {
      for (const [o, t] of JUMPS[i]) if (s.pos[o] === 1 && s.pos[t] === 0) out.push({ from: i, to: t, over: o });
    }
    for (let i = 0; i < N; i++) if (s.pos[i] === 2) {
      for (const t of STEPS[i]) if (s.pos[t] === 0) out.push({ from: i, to: t });
    }
    return out;
  }
  function goatMoves(s) {
    const out = [];
    if (s.toPlace > 0) { for (let i = 0; i < N; i++) if (s.pos[i] === 0) out.push({ to: i, place: true }); return out; }
    for (let i = 0; i < N; i++) if (s.pos[i] === 1) for (const t of STEPS[i]) if (s.pos[t] === 0) out.push({ from: i, to: t });
    return out;
  }
  const moves = s => (s.turn === 'T' ? tigerMoves(s) : goatMoves(s));
  function play(s, m) {
    const pos = s.pos.slice();
    let { toPlace, eaten, quiet } = s;
    if (m.place) { pos[m.to] = 1; toPlace--; }
    else { pos[m.to] = pos[m.from]; pos[m.from] = 0; }
    if (m.over !== undefined) { pos[m.over] = 0; eaten++; quiet = 0; }
    else if (s.toPlace === 0) quiet++;
    return { pos, toPlace, eaten, quiet, target: s.target, turn: s.turn === 'T' ? 'G' : 'T', ply: s.ply + 1 };
  }
  function result(s) {
    if (s.eaten >= s.target) return { win: 'T', why: 'eaten' };
    if (s.quiet >= QUIET_LIMIT) return { win: 'draw', why: 'quiet' };
    if (s.turn === 'T' && tigerMoves(s).length === 0) return { win: 'G', why: 'trapped' };
    if (s.turn === 'G' && goatMoves(s).length === 0) return { win: 'T', why: 'stuck' };
    return null;
  }
  function stuckTigers(s) {
    let n = 0;
    for (let i = 0; i < N; i++) if (s.pos[i] === 2) {
      const free = STEPS[i].some(t => s.pos[t] === 0) || JUMPS[i].some(([o, t]) => s.pos[o] === 1 && s.pos[t] === 0);
      if (!free) n++;
    }
    return n;
  }
  function inDanger(s) {
    const set = new Set();
    for (let i = 0; i < N; i++) if (s.pos[i] === 2) for (const [o, t] of JUMPS[i]) if (s.pos[o] === 1 && s.pos[t] === 0) set.add(o);
    return set;
  }
  function evaluate(s) {
    const r = result(s);
    if (r) return r.win === 'T' ? 100000 - s.ply : r.win === 'G' ? -100000 + s.ply : 0;
    let mob = 0, threat = 0;
    for (let i = 0; i < N; i++) if (s.pos[i] === 2) {
      for (const t of STEPS[i]) if (s.pos[t] === 0) mob++;
      for (const [o, t] of JUMPS[i]) if (s.pos[o] === 1 && s.pos[t] === 0) threat++;
    }
    return s.eaten * 1000 + threat * 120 + mob * 12 - stuckTigers(s) * 60;
  }
  const TIMEOUT = {};
  let deadline = 0, nodes = 0;
  function search(s, depth, alpha, beta) {
    if (deadline && (++nodes & 255) === 0 && Date.now() > deadline) throw TIMEOUT;
    const r = result(s);
    if (r || depth === 0) return evaluate(s);
    const ms = moves(s);
    if (s.turn === 'T') {
      let best = -Infinity;
      for (const m of ms) { best = Math.max(best, search(play(s, m), depth - 1, alpha, beta)); alpha = Math.max(alpha, best); if (alpha >= beta) break; }
      return best;
    }
    let best = Infinity;
    for (const m of ms) { best = Math.min(best, search(play(s, m), depth - 1, alpha, beta)); beta = Math.min(beta, best); if (alpha >= beta) break; }
    return best;
  }
  const LEVELS = {
    gentle: { depth: 1, noise: 0.45, ms: 0 },
    medium: { depth: 3, noise: 0.12, ms: 700 },
    clever: { depth: 7, noise: 0, ms: 1800 },
  };
  function bestMove(s, level) {
    const L = LEVELS[level] || LEVELS.medium;
    const ms = moves(s);
    if (!ms.length) return null;
    if (Math.random() < L.noise) {
      if (s.turn === 'T') { const j = ms.filter(m => m.over !== undefined); if (j.length && Math.random() < 0.6) return j[Math.floor(Math.random() * j.length)]; }
      return ms[Math.floor(Math.random() * ms.length)];
    }
    const sign = s.turn === 'T' ? 1 : -1;
    const end = Date.now() + L.ms;
    let picks = [ms[0]];
    for (let d = 1; d <= L.depth; d++) {
      deadline = d > 1 ? end : 0;
      let best = -Infinity, cur = [];
      try {
        for (const m of ms) {
          const v = sign * search(play(s, m), d - 1, -Infinity, Infinity);
          if (v > best + 1e-9) { best = v; cur = [m]; } else if (Math.abs(v - best) < 1e-9) cur.push(m);
        }
      } catch (e) { deadline = 0; if (e === TIMEOUT) break; throw e; }
      deadline = 0; picks = cur;
      if (Math.abs(best) >= 90000) break;
    }
    return picks[Math.floor(Math.random() * picks.length)];
  }
  return { N, GOATS, LINES, QUIET_LIMIT, newGame, moves, play, result, stuckTigers, inDanger, bestMove };
})();

/* =====================================================================
   Board layout (drawing only). Same 23 points and lines as the engine,
   with rows spaced further apart so pieces near the apex are easy to tap.
   ===================================================================== */
const RAYS = [-3, -1, 1, 3], DY = [2.1, 3.1, 4.1], DB = 5.1, DS = 3.4;
const DXY = [[0, 0]];
for (const y of DY) { DXY.push([-DS, y]); for (const r of RAYS) DXY.push([r * y / DB, y]); DXY.push([DS, y]); }
for (const r of RAYS) DXY.push([r, DB]);

const C = {
  bg: '#120C08', panel: '#221810', panel2: '#2D2016', gold: '#E9C98A', goldDim: '#9C7F4C',
  text: '#F6EAD3', sub: '#B9A687', tiger: '#F08A24', goat: '#F4EBD8', danger: '#FF5D5D', ok: '#6EE7B7', hint: '#FFD166',
};

/* =====================================================================
   Small UI pieces
   ===================================================================== */
function Seg({ options, value, onChange }) {
  return (
    <View style={S.seg}>
      {options.map(o => (
        <Pressable key={String(o.v)} onPress={() => onChange(o.v)} style={[S.segItem, value === o.v && S.segOn]}>
          <Text style={[S.segText, value === o.v && S.segTextOn]}>{o.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}
function Toggle({ label, value, onChange }) {
  return (
    <Pressable onPress={() => onChange(!value)} style={S.toggleRow}>
      <Text style={S.toggleLabel}>{label}</Text>
      <View style={[S.switch, value && S.switchOn]}><View style={[S.knob, value && S.knobOn]} /></View>
    </Pressable>
  );
}
function Btn({ label, icon, onPress, disabled, primary }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} style={({ pressed }) => [S.btn, primary && S.btnPrimary, disabled && { opacity: 0.4 }, pressed && { transform: [{ scale: 0.97 }] }]}>
      {icon ? <Text style={S.btnIcon}>{icon}</Text> : null}
      <Text style={[S.btnText, primary && { color: '#2A1606' }]}>{label}</Text>
    </Pressable>
  );
}

/* A piece that glides between points, pops in when placed and fades when eaten. */
function Piece({ p, x, y, size, selected, danger, pulse }) {
  const pos = useRef(new Animated.ValueXY({ x: x - size / 2, y: y - size / 2 })).current;
  const pop = useRef(new Animated.Value(0)).current;
  const alive = useRef(new Animated.Value(p.dead ? 0 : 1)).current;
  const sel = useRef(new Animated.Value(1)).current;
  useEffect(() => { Animated.spring(pop, { toValue: 1, friction: 5, tension: 140, useNativeDriver: true }).start(); }, []);
  useEffect(() => {
    Animated.timing(pos, { toValue: { x: x - size / 2, y: y - size / 2 }, duration: 280, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [x, y, size]);
  useEffect(() => { Animated.timing(alive, { toValue: p.dead ? 0 : 1, duration: 320, useNativeDriver: true }).start(); }, [p.dead]);
  useEffect(() => { Animated.spring(sel, { toValue: selected ? 1.18 : 1, friction: 6, useNativeDriver: true }).start(); }, [selected]);
  const scale = Animated.multiply(Animated.multiply(pop, alive.interpolate({ inputRange: [0, 1], outputRange: [0.3, 1] })), sel);
  const isT = p.k === 'T';
  return (
    <Animated.View pointerEvents="none" style={{ position: 'absolute', left: 0, top: 0, width: size, height: size, opacity: alive, transform: [...pos.getTranslateTransform(), { scale }] }}>
      {danger && <Animated.View style={[S.ring, { width: size + 12, height: size + 12, borderRadius: (size + 12) / 2, left: -6, top: -6, borderColor: C.danger, opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.25, 1] }) }]} />}
      {selected && <View style={[S.ring, { width: size + 10, height: size + 10, borderRadius: (size + 10) / 2, left: -5, top: -5, borderColor: C.gold }]} />}
      <View style={[S.token, { width: size, height: size, borderRadius: size / 2 }, isT ? S.tokenT : S.tokenG]}>
        <Text style={{ fontSize: size * 0.56 }}>{isT ? '🐯' : '🐐'}</Text>
      </View>
    </Animated.View>
  );
}
function Glow({ x, y, size, color, pulse, solid }) {
  return (
    <Animated.View pointerEvents="none" style={{
      position: 'absolute', left: x - size / 2, top: y - size / 2, width: size, height: size, borderRadius: size / 2,
      borderWidth: solid ? 0 : 3, borderColor: color, backgroundColor: solid ? color : 'transparent',
      opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: solid ? [0.3, 0.75] : [1, 0.45] }),
      transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.88, 1.12] }) }],
    }} />
  );
}

/* =====================================================================
   Game screen
   ===================================================================== */
const makeGame = target => ({
  s: E.newGame(target),
  pieces: [{ id: 't0', k: 'T', at: 0, dead: false }, { id: 't1', k: 'T', at: 3, dead: false }, { id: 't2', k: 'T', at: 4, dead: false }],
  hist: [], last: null, sel: null, uid: 0,
});

function Game({ cfg, onExit, onAgain }) {
  const { width } = useWindowDimensions();
  const W = Math.min(width - 16, 520);
  const geo = useMemo(() => {
    const pad = 22, padT = 30, padB = 30;
    const ux = (W - 2 * pad) / (2 * DS), uy = ux * 1.12;
    return {
      W, H: padT + DB * uy + padB, ps: Math.min(ux * 0.7, 32), hit: 36,
      X: DXY.map(p => pad + (p[0] + DS) * ux), Y: DXY.map(p => padT + p[1] * uy),
    };
  }, [W]);

  const [g, setG] = useState(() => makeGame(cfg.target));
  const [thinking, setThinking] = useState(false);
  const [hint, setHint] = useState(null);
  const [showRes, setShowRes] = useState(false);
  const pulse = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const a = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: 1, duration: 800, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      Animated.timing(pulse, { toValue: 0, duration: 800, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
    ]));
    a.start();
    return () => a.stop();
  }, []);

  const cpu = cfg.mode === 'cpu';
  const res = E.result(g.s);
  const cpuTurn = cpu && !res && g.s.turn !== cfg.human;

  const apply = m => {
    if (m.over !== undefined && cfg.vibrate) Vibration.vibrate(70);
    setHint(null);
    setG(p => {
      const s = E.play(p.s, m);
      let pieces = p.pieces, uid = p.uid;
      if (m.place) { uid++; pieces = [...pieces, { id: 'g' + uid, k: 'G', at: m.to, dead: false }]; }
      else pieces = pieces.map(q => (!q.dead && q.at === m.from ? { ...q, at: m.to } : q));
      if (m.over !== undefined) pieces = pieces.map(q => (!q.dead && q.at === m.over ? { ...q, dead: true } : q));
      return { s, pieces, uid, hist: [...p.hist, { s: p.s, pieces: p.pieces, last: p.last }], last: m, sel: null };
    });
  };

  // Computer move (runs after the "thinking" label has painted).
  useEffect(() => {
    if (!cpuTurn) return;
    setThinking(true);
    const id = setTimeout(() => {
      const m = E.bestMove(g.s, cfg.level);
      setThinking(false);
      if (m) apply(m);
    }, 500);
    return () => { clearTimeout(id); setThinking(false); };
  }, [g.s, cpuTurn]);

  useEffect(() => {
    if (!res) { setShowRes(false); return; }
    if (cfg.vibrate) Vibration.vibrate([0, 80, 60, 120]);
    const t = setTimeout(() => setShowRes(true), 700);
    return () => clearTimeout(t);
  }, [!!res]);

  const tap = i => {
    if (res || cpuTurn || thinking) return;
    const s = g.s, ms = E.moves(s);
    if (s.turn === 'G' && s.toPlace > 0) { const m = ms.find(x => x.to === i); if (m) apply(m); return; }
    if (g.sel !== null) { const m = ms.find(x => x.from === g.sel && x.to === i); if (m) { apply(m); return; } }
    const mine = s.turn === 'G' ? 1 : 2;
    if (s.pos[i] === mine && ms.some(x => x.from === i)) setG(p => ({ ...p, sel: i }));
    else setG(p => ({ ...p, sel: null }));
  };
  const undo = () => {
    if (thinking) return;
    setHint(null);
    setG(p => {
      let k = -1;
      for (let i = p.hist.length - 1; i >= 0; i--) if (!cpu || p.hist[i].s.turn === cfg.human) { k = i; break; }
      if (k < 0) return p;
      const h = p.hist[k];
      return { s: h.s, pieces: h.pieces, uid: p.uid, hist: p.hist.slice(0, k), last: h.last, sel: null };
    });
  };
  const showHint = () => {
    if (res || cpuTurn || thinking) return;
    setThinking(true);
    setTimeout(() => { const m = E.bestMove(g.s, 'medium'); setThinking(false); setHint(m); }, 40);
  };

  const s = g.s, ms = res ? [] : E.moves(s);
  const placing = s.turn === 'G' && s.toPlace > 0 && !cpuTurn && !res;
  const dests = g.sel !== null && !cpuTurn ? ms.filter(m => m.from === g.sel) : [];
  const danger = cfg.danger && !res ? E.inDanger(s) : new Set();
  const goatsOnBoard = g.pieces.filter(p => p.k === 'G' && !p.dead).length;
  const trapped = E.stuckTigers(s);
  const youSide = !cpu ? null : cfg.human;

  let status;
  if (res) status = 'Game over';
  else if (cpuTurn) status = s.turn === 'G' ? 'Goats are thinking…' : 'Tigers are thinking…';
  else if (s.turn === 'G') status = (cpu ? 'Your turn. ' : 'Goats: ') + (s.toPlace > 0 ? `place a goat (${s.toPlace} left)` : g.sel !== null ? 'tap a glowing point' : 'select a goat to move');
  else status = (cpu ? 'Your turn. ' : 'Tigers: ') + (g.sel !== null ? 'tap a glowing point' : 'select a tiger to step or jump');

  let head = '', body = '';
  if (res) {
    if (res.win === 'draw') { head = 'Draw'; body = `No goat was eaten for ${E.QUIET_LIMIT} moves.`; }
    else {
      head = cpu ? (res.win === cfg.human ? 'You win!' : 'You lose') : (res.win === 'T' ? 'Tigers win!' : 'Goats win!');
      body = res.why === 'eaten' ? `${s.target} goats were eaten.` : res.why === 'stuck' ? 'The goats have no legal move.' : 'All the tigers are trapped.';
    }
  }

  const { X, Y, ps, hit, H } = geo;
  return (
    <View style={S.screen}>
      <View style={S.topBar}>
        <Pressable onPress={onExit} style={S.iconBtn}><Text style={S.iconBtnText}>←</Text></Pressable>
        <Text style={S.topTitle}>Aadu Puli Attam</Text>
        <View style={S.iconBtn} />
      </View>

      <View style={S.cards}>
        <View style={[S.card, s.turn === 'G' && !res && S.cardOn]}>
          <Text style={S.cardEmoji}>🐐</Text>
          <View style={{ flex: 1 }}>
            <Text style={S.cardName}>Goats{youSide === 'G' ? ' (you)' : youSide === 'T' ? ' (computer)' : ''}</Text>
            <Text style={S.cardLine}>To place: {s.toPlace}</Text>
            <Text style={S.cardLine}>On board: {goatsOnBoard}</Text>
          </View>
        </View>
        <View style={[S.card, s.turn === 'T' && !res && S.cardOnT]}>
          <Text style={S.cardEmoji}>🐯</Text>
          <View style={{ flex: 1 }}>
            <Text style={S.cardName}>Tigers{youSide === 'T' ? ' (you)' : youSide === 'G' ? ' (computer)' : ''}</Text>
            <Text style={S.cardLine}>Eaten {s.eaten} of {s.target}</Text>
            <View style={S.dots}>{Array.from({ length: s.target }).map((_, i) => <View key={i} style={[S.dot, i < s.eaten && S.dotOn]} />)}</View>
          </View>
        </View>
      </View>

      <View style={S.statusBar}>
        {thinking && <ActivityIndicator color={C.gold} style={{ marginRight: 8 }} />}
        <Text style={S.statusText}>{status}</Text>
      </View>

      <View style={{ width: W, height: H, alignSelf: 'center' }}>
        <Svg width={W} height={H} style={StyleSheet.absoluteFill}>
          <Defs>
            <LinearGradient id="wood" x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor="#7C4C26" /><Stop offset="1" stopColor="#4F2E15" />
            </LinearGradient>
          </Defs>
          <Rect x="1" y="1" width={W - 2} height={H - 2} rx="24" fill="url(#wood)" />
          <Rect x="7" y="7" width={W - 14} height={H - 14} rx="19" fill="none" stroke="#C9A15B" strokeOpacity="0.45" strokeWidth="1.5" />
          {E.LINES.map((l, k) => {
            const pts = l.map(i => `${X[i]},${Y[i]}`).join(' ');
            return (
              <React.Fragment key={k}>
                <Polyline points={pts} fill="none" stroke="#2A160A" strokeOpacity="0.55" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
                <Polyline points={pts} fill="none" stroke={C.gold} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
              </React.Fragment>
            );
          })}
          {g.last && g.last.from !== undefined && (
            <Line x1={X[g.last.from]} y1={Y[g.last.from]} x2={X[g.last.to]} y2={Y[g.last.to]} stroke={g.last.over !== undefined ? C.danger : C.ok} strokeWidth="5" strokeOpacity="0.75" strokeLinecap="round" />
          )}
          {DXY.map((_, i) => <Circle key={i} cx={X[i]} cy={Y[i]} r="5.5" fill="#2A160A" stroke={C.gold} strokeWidth="1.5" />)}
        </Svg>

        {placing && ms.map(m => <Glow key={'p' + m.to} x={X[m.to]} y={Y[m.to]} size={14} color={C.goat} pulse={pulse} solid />)}
        {dests.map(m => (
          <React.Fragment key={'d' + m.to}>
            <Glow x={X[m.to]} y={Y[m.to]} size={ps + 8} color={m.over !== undefined ? C.danger : C.ok} pulse={pulse} />
            {m.over !== undefined && <Glow x={X[m.over]} y={Y[m.over]} size={ps + 14} color={C.danger} pulse={pulse} />}
          </React.Fragment>
        ))}
        {hint && hint.from !== undefined && <Glow x={X[hint.from]} y={Y[hint.from]} size={ps + 10} color={C.hint} pulse={pulse} />}
        {hint && <Glow x={X[hint.to]} y={Y[hint.to]} size={ps + 10} color={C.hint} pulse={pulse} />}

        {g.pieces.map(p => (
          <Piece key={p.id} p={p} x={X[p.at]} y={Y[p.at]} size={ps} selected={!p.dead && g.sel === p.at} danger={!p.dead && danger.has(p.at)} pulse={pulse} />
        ))}
        {DXY.map((_, i) => (
          <Pressable key={'h' + i} onPress={() => tap(i)} style={{ position: 'absolute', left: X[i] - hit / 2, top: Y[i] - hit / 2, width: hit, height: hit }} />
        ))}
      </View>

      <View style={S.chips}>
        <View style={S.chip}><Text style={S.chipText}>Tigers trapped {trapped} of 3</Text></View>
        <View style={S.chip}><Text style={S.chipText}>{s.toPlace > 0 ? 'Placing goats' : `Quiet moves ${s.quiet} of ${E.QUIET_LIMIT}`}</Text></View>
      </View>

      <View style={S.controls}>
        <Btn icon="↶" label="Undo" onPress={undo} disabled={thinking || g.hist.length === 0} />
        <Btn icon="💡" label="Hint" onPress={showHint} disabled={!!res || cpuTurn || thinking} />
        <Btn icon="⟳" label="Restart" onPress={onAgain} />
      </View>

      {res && showRes && (
        <View style={S.overlay}>
          <View style={S.resultCard}>
            <Text style={S.resultEmoji}>{res.win === 'draw' ? '🤝' : res.win === 'T' ? '🐯' : '🐐'}</Text>
            <Text style={S.resultHead}>{head}</Text>
            <Text style={S.resultBody}>{body}</Text>
            <Btn primary label="Play again" onPress={onAgain} />
            <Btn label="View board" onPress={() => setShowRes(false)} />
            <Btn label="Menu" onPress={onExit} />
          </View>
        </View>
      )}
    </View>
  );
}

/* =====================================================================
   Menu and rules
   ===================================================================== */
function Menu({ cfg, setCfg, onStart, onRules }) {
  const set = (k, v) => setCfg(c => ({ ...c, [k]: v }));
  return (
    <ScrollView contentContainerStyle={S.menu}>
      <Text style={S.tamil}>ஆடு புலி ஆட்டம்</Text>
      <Text style={S.title}>Aadu Puli Attam</Text>
      <Text style={S.tagline}>Goats and tigers, a traditional strategy game</Text>
      <View style={S.hero}><Text style={S.heroEmoji}>🐐</Text><Text style={S.heroVs}>vs</Text><Text style={S.heroEmoji}>🐯</Text></View>

      <View style={S.panel}>
        <Text style={S.label}>Game mode</Text>
        <Seg value={cfg.mode} onChange={v => set('mode', v)} options={[{ v: 'cpu', label: 'Vs computer' }, { v: 'two', label: 'Two players' }]} />
        {cfg.mode === 'cpu' && <>
          <Text style={S.label}>You play as</Text>
          <Seg value={cfg.human} onChange={v => set('human', v)} options={[{ v: 'G', label: '🐐 Goats' }, { v: 'T', label: '🐯 Tigers' }]} />
          <Text style={S.label}>Computer level</Text>
          <Seg value={cfg.level} onChange={v => set('level', v)} options={[{ v: 'gentle', label: 'Gentle' }, { v: 'medium', label: 'Medium' }, { v: 'clever', label: 'Clever' }]} />
        </>}
        <Text style={S.label}>Goats the tigers must eat to win</Text>
        <Seg value={cfg.target} onChange={v => set('target', v)} options={[{ v: 4, label: '4' }, { v: 5, label: '5' }, { v: 6, label: '6' }]} />
        <Toggle label="Warn when a goat can be eaten" value={cfg.danger} onChange={v => set('danger', v)} />
        <Toggle label="Vibration" value={cfg.vibrate} onChange={v => set('vibrate', v)} />
      </View>

      <Btn primary label="Start game" onPress={onStart} />
      <Btn label="How to play" onPress={onRules} />
    </ScrollView>
  );
}

function Rules({ onBack }) {
  const items = [
    ['Goal for the tigers', 'Eat the chosen number of goats (5 by default) by jumping over them.'],
    ['Goal for the goats', 'Trap all three tigers so none of them can step or jump.'],
    ['Start', 'Three tigers start on the board. The goats begin with 15 goats in hand, and goats move first.'],
    ['Placing goats', 'Goats take turns placing one goat on any empty point. Goats cannot move until all 15 are placed.'],
    ['Moving', 'After placement, a goat slides along a line to a neighbouring empty point. A tiger does the same.'],
    ['Eating', 'A tiger can jump along a line over a neighbouring goat onto the empty point behind it. The goat is removed. Eating is not forced.'],
    ['Result', `If no goat is eaten for ${E.QUIET_LIMIT} moves after placement, the game is a draw. If the goats cannot move, the tigers win.`],
    ['Tips', 'Keep goats in pairs along a line so there is no empty point behind them. Use the hint button when you are stuck.'],
  ];
  return (
    <ScrollView contentContainerStyle={S.menu}>
      <Text style={S.title}>How to play</Text>
      {items.map(([h, t]) => (
        <View key={h} style={S.panel}><Text style={S.ruleHead}>{h}</Text><Text style={S.ruleText}>{t}</Text></View>
      ))}
      <Btn primary label="Back" onPress={onBack} />
    </ScrollView>
  );
}

/* =====================================================================
   App
   ===================================================================== */
export default function App() {
  const [screen, setScreen] = useState('menu');
  const [run, setRun] = useState(0);
  const [cfg, setCfg] = useState({ mode: 'cpu', human: 'G', level: 'medium', target: 5, danger: true, vibrate: true });

  useEffect(() => {
    const h = BackHandler.addEventListener('hardwareBackPress', () => {
      if (screen !== 'menu') { setScreen('menu'); return true; }
      return false;
    });
    return () => h.remove();
  }, [screen]);

  return (
    <View style={S.root}>
      <StatusBar barStyle="light-content" backgroundColor={C.bg} />
      {screen === 'menu' && <Menu cfg={cfg} setCfg={setCfg} onStart={() => { setRun(r => r + 1); setScreen('game'); }} onRules={() => setScreen('rules')} />}
      {screen === 'rules' && <Rules onBack={() => setScreen('menu')} />}
      {screen === 'game' && <Game key={run} cfg={cfg} onExit={() => setScreen('menu')} onAgain={() => setRun(r => r + 1)} />}
    </View>
  );
}

/* =====================================================================
   Styles
   ===================================================================== */
const S = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg, paddingTop: Platform.OS === 'android' ? StatusBar.currentHeight || 24 : 44 },
  screen: { flex: 1, paddingHorizontal: 8 },
  menu: { padding: 18, paddingBottom: 40, alignItems: 'stretch' },
  tamil: { color: C.gold, fontSize: 20, textAlign: 'center', marginTop: 6 },
  title: { color: C.text, fontSize: 32, fontWeight: '900', textAlign: 'center', marginTop: 2, marginBottom: 6 },
  tagline: { color: C.sub, fontSize: 14, textAlign: 'center' },
  hero: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginVertical: 18 },
  heroEmoji: { fontSize: 64 }, heroVs: { color: C.goldDim, fontSize: 18, fontWeight: '800', marginHorizontal: 18 },
  panel: { backgroundColor: C.panel, borderRadius: 18, padding: 16, marginBottom: 14, borderWidth: 1, borderColor: '#3A2A1C' },
  label: { color: C.sub, fontSize: 12, fontWeight: '800', letterSpacing: 0.6, marginTop: 10, marginBottom: 8 },
  seg: { flexDirection: 'row', backgroundColor: C.bg, borderRadius: 14, padding: 4 },
  segItem: { flex: 1, paddingVertical: 11, borderRadius: 11, alignItems: 'center' },
  segOn: { backgroundColor: C.gold },
  segText: { color: C.sub, fontWeight: '700', fontSize: 14 }, segTextOn: { color: '#2A1606' },
  toggleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 12 },
  toggleLabel: { color: C.text, fontSize: 15, flex: 1, paddingRight: 12 },
  switch: { width: 46, height: 26, borderRadius: 13, backgroundColor: '#3A2A1C', padding: 3 },
  switchOn: { backgroundColor: C.gold }, knob: { width: 20, height: 20, borderRadius: 10, backgroundColor: C.sub },
  knobOn: { backgroundColor: '#2A1606', alignSelf: 'flex-end' },
  btn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', backgroundColor: C.panel2, borderRadius: 16, paddingVertical: 14, paddingHorizontal: 18, marginTop: 10, borderWidth: 1, borderColor: '#4A3523', flexGrow: 1 },
  btnPrimary: { backgroundColor: C.gold, borderColor: C.gold },
  btnText: { color: C.text, fontWeight: '800', fontSize: 16 }, btnIcon: { fontSize: 16, marginRight: 8, color: C.text },
  ruleHead: { color: C.gold, fontWeight: '900', fontSize: 15, marginBottom: 4 }, ruleText: { color: C.text, fontSize: 14, lineHeight: 21 },

  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 6 },
  iconBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' }, iconBtnText: { color: C.gold, fontSize: 24, fontWeight: '800' },
  topTitle: { color: C.text, fontSize: 17, fontWeight: '800' },
  cards: { flexDirection: 'row', gap: 8, marginBottom: 8 },
  card: { flex: 1, flexDirection: 'row', alignItems: 'center', backgroundColor: C.panel, borderRadius: 16, padding: 10, borderWidth: 2, borderColor: 'transparent' },
  cardOn: { borderColor: C.goat, backgroundColor: C.panel2 }, cardOnT: { borderColor: C.tiger, backgroundColor: C.panel2 },
  cardEmoji: { fontSize: 30, marginRight: 8 }, cardName: { color: C.text, fontWeight: '800', fontSize: 14 }, cardLine: { color: C.sub, fontSize: 12, marginTop: 1 },
  dots: { flexDirection: 'row', gap: 4, marginTop: 4 }, dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: '#3A2A1C' }, dotOn: { backgroundColor: C.tiger },
  statusBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', minHeight: 40, marginBottom: 6 },
  statusText: { color: C.gold, fontSize: 15, fontWeight: '800', textAlign: 'center' },
  chips: { flexDirection: 'row', justifyContent: 'center', gap: 8, marginTop: 10 },
  chip: { backgroundColor: C.panel, borderRadius: 12, paddingVertical: 6, paddingHorizontal: 12 }, chipText: { color: C.sub, fontSize: 12, fontWeight: '700' },
  controls: { flexDirection: 'row', gap: 8, marginTop: 4 },

  token: { alignItems: 'center', justifyContent: 'center', borderWidth: 2, elevation: 6, shadowColor: '#000', shadowOpacity: 0.4, shadowRadius: 4, shadowOffset: { width: 0, height: 2 } },
  tokenG: { backgroundColor: C.goat, borderColor: '#B79B6A' }, tokenT: { backgroundColor: C.tiger, borderColor: '#7A3A00' },
  ring: { position: 'absolute', borderWidth: 3 },

  overlay: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(10,6,3,0.82)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  resultCard: { width: '100%', maxWidth: 360, backgroundColor: C.panel, borderRadius: 24, padding: 22, borderWidth: 1, borderColor: C.goldDim },
  resultEmoji: { fontSize: 56, textAlign: 'center' }, resultHead: { color: C.text, fontSize: 28, fontWeight: '900', textAlign: 'center', marginTop: 6 },
  resultBody: { color: C.sub, fontSize: 15, textAlign: 'center', marginTop: 6, marginBottom: 10 },
});
