(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ArchEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';
const OPS = {light:1,lightPassed:2,lightIfNeighborBlank:3,lightIfJtrig:4,bonusNext:5,attr:6,adjustNear:7,adjustLand:8,swap:9,skipNearEnd:10,skipEnd:11,skipAny:12,guard:13,draw:14,drawNext:15,whirl:16,steam:17,freeRepair:18};
const names = ['POS','TURN','ACT','LIGHT','BL_COUNT','BL_CW','BL_CCW','BL_NEXT','BL_O','SKIP_ANY','SKIP_CW','SKIP_CCW','GUARD','DRAW5','ICE','TRAV','STEAM','FREE','JTRIG','PLAYS','RNG','BRNG','STATUS','EVENTS','DRAW_LEN','DISC_LEN','HAND_LEN','DRAFT','TIER','MODE','TEAM0','TEAM1','TEAM2','J0','J1','J2','TRIG0','TRIG1','TRIG2','CHG0','CHG1','CHG2','WHIRL','LASTPLAY','ENDB'];
const V = {}; names.forEach((n, i) => V[n] = i); const VN = names.length;
const FLAT = 0, OPP = 1, POS = 2, NEG = 3;
const cls = (a, b) => (a === 0 || b === 0) ? FLAT : (a * b < 0 ? OPP : (a > 0 ? POS : NEG));

function create(content) {
  const N = content.board.size, R = content.rules, CJ = content.board.junctions, WC = content.board.worldCells;
  const cardIds = Object.keys(content.cards), cardIdx = {};
  const compileOps = ops => ops.map(o => ({op: OPS[o.op], n: o.n || 0, a: o.a || 0, d: o.d || 0, range: o.range || 0, where: o.where === 'land' ? 0 : o.where === 'next' ? 1 : 2}));
  const cards = cardIds.map((id, i) => { cardIdx[id] = i; const c = content.cards[id]; return {id, name: c.name, steps: c.steps, jump: !!c.jump, ops: compileOps(c.ops), text: c.text, aiValue: c.aiValue || 0}; });
  const chars = content.chars.map(c => ({id: c.id, name: c.name, world: c.world, attr: c.attr, passive: compileOps(c.passive), passiveText: c.passiveText, deck: c.deck.map(x => cardIdx[x]), pool: c.pool.map(x => cardIdx[x])}));
  const ckeys = ['flat','opp','pos','neg'];
  const rxNames = [], rxBase = [], rxOps = [], rxText = [];
  const rxTable = new Int8Array(16); const rxIndex = {};
  Object.keys(content.reactions).forEach(k => { const r = content.reactions[k]; rxIndex[k] = rxNames.length; rxNames.push(r.name); rxBase.push(r.light); rxOps.push(compileOps(r.ops)); rxText.push(r.text); });
  if (R.whirlSwap) rxText[rxIndex['opp|opp']] = '+1 光，交界左右兩格的濕度互換';
  for (let t = 0; t < 4; t++) for (let h = 0; h < 4; h++) rxTable[t*4+h] = (t === 0 || h === 0) ? rxIndex['meet'] : rxIndex[ckeys[t] + '|' + ckeys[h]];
  const bonusRules = content.reactionBonus.map(b => ({a: b.attr, c: ckeys.indexOf(b.class), l: b.light}));

  function makeState() {
    return {v: new Int32Array(VN), owner: new Int8Array(N), attr: new Int8Array(N*4), blank: new Uint8Array(N), mem: new Uint8Array(N), jcount: new Uint8Array(N), jmask: new Uint16Array(N),
      draw: new Int16Array(64), disc: new Int16Array(64), hand: new Int16Array(16), skin: new Uint8Array(8), log: null, stats: null};
  }
  function copyState(d, s) {
    d.v.set(s.v); d.owner.set(s.owner); d.attr.set(s.attr); d.blank.set(s.blank); d.mem.set(s.mem); d.jcount.set(s.jcount); d.jmask.set(s.jmask);
    d.draw.set(s.draw); d.disc.set(s.disc); d.hand.set(s.hand); d.skin.set(s.skin); return d;
  }
  const mod = x => ((x % N) + N) % N;
  function rnd(s) { const v = s.v; let t = (v[V.RNG] = (v[V.RNG] + 0x6D2B79F5) | 0); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
  function rndB(s) { const v = s.v; let t = (v[V.BRNG] = (v[V.BRNG] + 0x6D2B79F5) | 0); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
  function shuffleDraw(s) { const d = s.draw, n = s.v[V.DRAW_LEN]; for (let i = n - 1; i > 0; i--) { const j = (rnd(s) * (i + 1)) | 0; const t = d[i]; d[i] = d[j]; d[j] = t; } }

  // cfg: {team:[a,b,c], mode:0(A)|1(融合), tier:1..3, seed}
  function reset(s, cfg) {
    const v = s.v; v.fill(0); s.blank.fill(0); s.mem.fill(0); s.attr.fill(0); s.jcount.fill(0); s.jmask.fill(0);
    v[V.TIER] = cfg.tier; v[V.MODE] = cfg.mode; v[V.TEAM0] = cfg.team[0]; v[V.TEAM1] = cfg.team[1]; v[V.TEAM2] = cfg.team[2];
    v[V.RNG] = (cfg.seed ^ 0x9E3779B9) | 0; v[V.BRNG] = (cfg.seed * 7 + 12345) | 0; rnd(s); rnd(s); rndB(s); rndB(s);
    for (let sl = 0; sl < 3; sl++) { const ch = chars[cfg.team[sl]]; for (const c of WC[sl]) { s.owner[c] = sl; for (let a = 0; a < 4; a++) s.attr[c*4+a] = ch.attr[a]; s.mem[c] = 1; } }
    for (let j = 0; j < 3; j++) { s.owner[CJ[j]] = 3; v[V.J0 + j] = CJ[j]; }
    const allW = [].concat(WC[0], WC[1], WC[2]); const O = allW[(rnd(s) * allW.length) | 0];
    s.blank[O] = 1; v[V.BL_COUNT] = 1; v[V.BL_CW] = O; v[V.BL_CCW] = O; v[V.BL_O] = O; v[V.BL_NEXT] = 0;
    let n = 0; for (let sl = 0; sl < 3; sl++) for (const id of chars[cfg.team[sl]].deck) s.draw[n++] = id;
    v[V.DRAW_LEN] = n; shuffleDraw(s);
    v[V.POS] = WC[0][content.board.startOffset]; v[V.ACT] = 1; v[V.STATUS] = 0;
    if (s.skin.fill) s.skin.fill(0);
  }
  function setSkin(s, charIdx, g) { s.skin[charIdx] = g ? 1 : 0; } // 外觀欄位，邏輯不變

  function drawCard(s) {
    const v = s.v;
    if (v[V.DRAW_LEN] === 0) { if (v[V.DISC_LEN] === 0) return false; for (let i = 0; i < v[V.DISC_LEN]; i++) s.draw[i] = s.disc[i]; v[V.DRAW_LEN] = v[V.DISC_LEN]; v[V.DISC_LEN] = 0; shuffleDraw(s); }
    s.hand[v[V.HAND_LEN]++] = s.draw[--v[V.DRAW_LEN]]; return true;
  }
  function startTurn(s) {
    const v = s.v; v[V.TURN]++; v[V.ACT] = (((v[V.TURN] - 1) / R.turnsPerAct) | 0) + 1;
    v[V.LIGHT] = 0; v[V.FREE] = 0; v[V.JTRIG] = 0; v[V.PLAYS] = 0; v[V.ENDB] = 0;
    const target = v[V.DRAW5] ? R.handSize + 1 : R.handSize; v[V.DRAW5] = 0;
    while (v[V.HAND_LEN] < target) if (!drawCard(s)) break;
  }
  const bonusMax = s => Math.min(R.maxBonus, s.v[V.ICE] * 2 + s.v[V.TRAV]);
  const isWorldLive = (s, c) => s.owner[c] < 3 && !s.blank[c];

  // play: hi | dir<<3 | bonus<<4 | ji<<8
  function legalPlays(s, out) {
    const v = s.v; let n = 0; const bm = bonusMax(s);
    for (let hi = 0; hi < v[V.HAND_LEN]; hi++) {
      let dup = false; for (let j = 0; j < hi; j++) if (s.hand[j] === s.hand[hi]) { dup = true; break; } if (dup) continue;
      const c = cards[s.hand[hi]];
      if (c.jump) { for (let ji = 0; ji < 3; ji++) { const cell = v[V.J0 + ji]; if (!s.blank[cell]) out[n++] = hi | (ji << 8); } }
      else for (let dir = 0; dir < 2; dir++) for (let b = 0; b <= bm; b++) out[n++] = hi | (dir << 3) | (b << 4);
    }
    return n;
  }
  function landing(s, play) {
    const hi = play & 7, dir = (play >> 3) & 1, b = (play >> 4) & 15, ji = (play >> 8) & 3; const c = cards[s.hand[hi]];
    if (c.jump) return s.v[V.J0 + ji];
    const st = c.steps + b; return mod(s.v[V.POS] + (dir ? -st : st));
  }
  const playSteps = (s, play) => cards[s.hand[play & 7]].steps + ((play >> 4) & 15);

  // --- ctx for ops (non-reentrant)
  let cL = 0, cSign = 1, cPass = 0, cSlot = 0, cLabel = '';
  function lg(s, text) { if (s.log) s.log.push(text); }
  function addLight(s, n, why) { if (n <= 0) return; s.v[V.LIGHT] += n; lg(s, why + '：+' + n + ' 光'); }
  function setAttrVal(s, c, a, val) {
    if (s.owner[c] === 3 || s.blank[c]) return false;
    val = val < -2 ? -2 : val > 2 ? 2 : val; const old = s.attr[c*4+a]; if (val === old) return false;
    s.attr[c*4+a] = val; s.v[V.CHG0 + s.owner[c]]++; return true;
  }
  function reactionIdx(s, c) { // returns idx or -1; light in RXL
    if (s.owner[c] !== 3 || s.blank[c]) return -1;
    const l = c === 0 ? N - 1 : c - 1, r = c === N - 1 ? 0 : c + 1;
    if (s.blank[l] || s.blank[r]) return -1;
    const A = s.attr; const idx = rxTable[cls(A[l*4], A[r*4]) * 4 + cls(A[l*4+1], A[r*4+1])];
    let light = rxBase[idx];
    if (light > 0) {
      for (const b of bonusRules) if (cls(A[l*4+b.a], A[r*4+b.a]) === b.c) light += b.l;
      if (R.gapLight) { const gap = Math.abs(A[l*4] - A[r*4]) + Math.abs(A[l*4+1] - A[r*4+1]); light = Math.max(1, light + (gap >> 1) - 1); } // V2
    }
    if (R.rotate) { if (s.jmask[c] & (1 << idx)) light = Math.max(0, light - 2); } // R2：同幕同格已觸發過這種反應 → -2（取代 V1）
    else if (R.fatigue) light = Math.max(0, light - s.jcount[c]); // V1
    RXL = light; return idx;
  }
  let RXL = 0;
  function potential(s) { let p = 0; for (let j = 0; j < 3; j++) { if (reactionIdx(s, s.v[V.J0 + j]) >= 0) p += RXL; } return p; }
  function editPotential(s, edits) {
    const old = edits.map(e => s.attr[e[0]*4+e[1]]); edits.forEach(e => s.attr[e[0]*4+e[1]] = e[2]);
    const p = potential(s); edits.forEach((e, i) => s.attr[e[0]*4+e[1]] = old[i]); return p;
  }
  // 預設子選擇（確定性，不用亂數）
  function defaultPick(s, kind, opts) {
    if (kind === 'edits') { let best = 0, bp = -1e9; for (let i = 0; i < opts.length; i++) { const p = editPotential(s, opts[i]); if (p > bp) { bp = p; best = i; } } return best; }
    if (kind === 'end') return s.v[V.BL_NEXT];
    return 0;
  }
  function pick(ch, s, kind, opts) { return (ch && ch.pick) ? ch.pick(s, kind, opts) : defaultPick(s, kind, opts); }

  function runOps(s, ops, why, ch) {
    const v = s.v;
    for (let k = 0; k < ops.length; k++) {
      const o = ops[k];
      switch (o.op) {
        case 1: addLight(s, o.n, why); break;
        case 2: addLight(s, o.n * cPass, why + '（經過交界×' + cPass + '）'); break;
        case 3: { const l = mod(cL - 1), r = mod(cL + 1); if (s.blank[l] || s.blank[r]) addLight(s, o.n, why + '（旁邊有空白）'); break; }
        case 4: if (v[V.JTRIG]) addLight(s, o.n, why + '（已踩過交界）'); break;
        case 5: if (o.n >= 2) v[V.ICE] = 1; else v[V.TRAV] = 1; lg(s, why + '：下一張牌可多走'); break;
        case 6: {
          const cells = o.where === 0 ? [cL] : o.where === 1 ? [mod(cL + cSign)] : [mod(cL - 1), mod(cL + 1)];
          for (const c of cells) if (setAttrVal(s, c, o.a, s.attr[c*4+o.a] + o.d)) lg(s, why + '：' + content.attrNames[o.a] + (o.d > 0 ? '+' : '') + o.d + '（格' + c + '）');
          break; }
        case 7: {
          const opts = []; for (let d = -o.range; d <= o.range; d++) { const c = mod(cL + d); if (!isWorldLive(s, c)) continue;
            for (let a = 0; a < 4; a++) for (const sg of [1, -1]) { const nv = s.attr[c*4+a] + sg * o.d; if (nv >= -2 && nv <= 2) opts.push([[c, a, nv]]); } }
          if (opts.length) { const e = opts[pick(ch, s, 'edits', opts)]; setAttrVal(s, e[0][0], e[0][1], e[0][2]); lg(s, why + '：改格' + e[0][0] + content.attrNames[e[0][1]] + '→' + e[0][2]); }
          break; }
        case 8: {
          if (!isWorldLive(s, cL)) break; const opts = [];
          for (let a = 0; a < 4; a++) for (const sg of [2, -2]) { const nv = s.attr[cL*4+a] + sg; if (nv >= -2 && nv <= 2) opts.push([[cL, a, nv]]); }
          if (opts.length) { const e = opts[pick(ch, s, 'edits', opts)]; setAttrVal(s, e[0][0], e[0][1], e[0][2]); lg(s, why + '：' + content.attrNames[e[0][1]] + '→' + e[0][2]); }
          break; }
        case 9: {
          if (!isWorldLive(s, cL)) break; const opts = [];
          for (const nb of [mod(cL - 1), mod(cL + 1)]) if (isWorldLive(s, nb)) { const e = []; for (let a = 0; a < 4; a++) { e.push([cL, a, s.attr[nb*4+a]]); e.push([nb, a, s.attr[cL*4+a]]); } opts.push(e); }
          if (opts.length) { const e = opts[pick(ch, s, 'edits', opts)]; const nb = e[1][0]; for (let a = 0; a < 4; a++) { const x = s.attr[cL*4+a], y = s.attr[nb*4+a]; setAttrVal(s, cL, a, y); setAttrVal(s, nb, a, x); } lg(s, why + '：與格' + nb + '交換屬性'); }
          break; }
        case 10: {
          if (v[V.BL_COUNT] === 0) { v[V.SKIP_CW]++; break; }
          const dist = (a, b) => { const d = Math.abs(a - b); return Math.min(d, N - d); };
          if (dist(cL, v[V.BL_CW]) <= dist(cL, v[V.BL_CCW])) v[V.SKIP_CW]++; else v[V.SKIP_CCW]++; lg(s, why + '：較近端下次生長跳過'); break; }
        case 11: { const e = pick(ch, s, 'end', [0, 1]); if (e === 0) v[V.SKIP_CW]++; else v[V.SKIP_CCW]++; lg(s, why + '：指定端下次生長跳過'); break; }
        case 12: v[V.SKIP_ANY]++; lg(s, why + '：空白下一次生長跳過'); break;
        case 13: v[V.GUARD] = cSlot + 1; break;
        case 14: for (let i = 0; i < o.n; i++) drawCard(s); lg(s, why + '：抽 ' + o.n + ' 張'); break;
        case 15: v[V.DRAW5] = 1; lg(s, why + '：下回合手牌目標 5 張'); break;
        case 16:
          if (R.whirlSwap) { // R1：交界左右兩格的濕度互換（+1 光是反應本身的光）
            const l = mod(cL - 1), r = mod(cL + 1);
            if (isWorldLive(s, l) && isWorldLive(s, r)) { const x = s.attr[l*4+1], y = s.attr[r*4+1]; const a = setAttrVal(s, l, 1, y), b = setAttrVal(s, r, 1, x); if (a || b) lg(s, why + '：格' + l + '與格' + r + '濕度互換'); }
          } else v[V.WHIRL] = 1;
          break;
        case 17: v[V.STEAM] = 1; lg(s, why + '：下一次被動觸發兩次'); break;
        case 18: v[V.FREE]++; break;
      }
    }
  }
  function land(s, c, ch) {
    const v = s.v;
    if (s.owner[c] === 3) {
      const idx = reactionIdx(s, c); if (idx < 0) { lg(s, '落在交界（有空白，無反應）'); return; }
      v[V.JTRIG] = 1; if (s.stats) { s.stats.react[idx]++; s.stats.cur |= (1 << idx); }
      cL = c; if (R.rotate) s.jmask[c] |= (1 << idx);
      if (R.fatigue && s.jcount[c] < 250) s.jcount[c]++; // V1：先算光（reactionIdx 已用舊計數），再加計數
      addLight(s, RXL, rxNames[idx]); if (!(RXL > 0)) lg(s, rxNames[idx] + '：' + rxText[idx]);
      runOps(s, rxOps[idx], rxNames[idx], ch);
    } else if (!s.blank[c]) {
      const slot = s.owner[c]; v[V.TRIG0 + slot]++; cSlot = slot; const chr = chars[v[V.TEAM0 + slot]];
      if (s.stats) s.stats.passive[v[V.TEAM0 + slot]]++;
      const times = v[V.STEAM] ? 2 : 1; v[V.STEAM] = 0;
      for (let t = 0; t < times; t++) { runOps(s, chr.passive, chr.name + '被動', ch); if (pushOn(s) && R.pushSize) addLight(s, Math.max(0, Math.floor((sizeOf(s, slot) - 8) / 2)), chr.name + '世界大小'); } // P2
    } else lg(s, '落在空白格（不觸發）');
  }
  function applyPlay(s, play, ch) {
    const v = s.v, hi = play & 7, dir = (play >> 3) & 1, ji = (play >> 8) & 3; let b = (play >> 4) & 15;
    const id = s.hand[hi], card = cards[id];
    for (let i = hi; i < v[V.HAND_LEN] - 1; i++) s.hand[i] = s.hand[i + 1]; v[V.HAND_LEN]--; s.disc[v[V.DISC_LEN]++] = id; v[V.PLAYS]++;
    if (b > bonusMax(s)) b = bonusMax(s); v[V.ICE] = 0; v[V.TRAV] = 0;
    let L, passes = 0, sign = dir ? -1 : 1;
    if (card.jump) { L = v[V.J0 + ji]; sign = 1; }
    else { const st = card.steps + b; for (let i = 1; i < st; i++) if (s.owner[mod(v[V.POS] + sign * i)] === 3) passes++; L = mod(v[V.POS] + sign * st); }
    v[V.POS] = L; v[V.WHIRL] = 0; cL = L; cSign = sign; cPass = passes;
    lg(s, card.name + (card.jump ? '→格' + L : '：走' + (card.steps + b) + (dir ? '（逆）' : '（順）') + '→格' + L));
    land(s, L, ch);
    cL = L; cSign = sign; cPass = passes;
    runOps(s, card.ops, card.name, ch);
    if (v[V.WHIRL]) { // 旋風：最後再走 1～2 格，不觸發落點
      v[V.WHIRL] = 0; const opts = []; for (const sg of [1, -1]) for (const k of [1, 2]) opts.push(mod(L + sg * k));
      const d = opts[pick(ch, s, 'whirl', opts)]; v[V.POS] = d; lg(s, '旋風：再走到格' + d);
    }
  }
  function previewPlay(s, play, scratch) {
    copyState(scratch, s); scratch.log = []; const l0 = scratch.v[V.LIGHT]; applyPlay(scratch, play, null);
    const r = {cell: landing(s, play), lines: scratch.log, light: scratch.v[V.LIGHT] - l0}; scratch.log = null; return r;
  }

  // --- 空白
  function repairEnd(s, e) {
    const v = s.v; if (v[V.BL_COUNT] === 0) return false;
    if (e === 0) { const c = v[V.BL_CW]; s.blank[c] = 0; v[V.BL_COUNT]--; v[V.BL_CW] = mod(c - 1); }
    else { const c = v[V.BL_CCW]; s.blank[c] = 0; v[V.BL_COUNT]--; v[V.BL_CCW] = mod(c + 1); }
    if (v[V.BL_COUNT] === 0) v[V.BL_NEXT] = 0; return true;
  }
  // --- P1：花光推交界（只在融合版、R.pushJ 開時）。act 編碼：0／1＝修順／逆時針端；2+j*2+(dir>0?0:1)＝花 pushCost 光把交界 j 往 dir 推 1 格；<0＝停
  const pushOn = s => !!R.pushJ && s.v[V.MODE] === 1;
  function canPush(s, j, dir) { const c = s.v[V.J0 + j], nj = mod(c + dir), w = s.owner[nj], bk = s.owner[mod(c - dir)]; return w < 3 && bk < 3 && sizeOf(s, w) >= 2; }
  function pushJunction(s, j, dir) { // 被推進的世界少 1 格、另一側多 1 格；變世界格的照第 4 輪規則處理屬性（有記憶就恢復，沒有就用世界預設）
    const v = s.v, c = v[V.J0 + j], nj = mod(c + dir), H = s.owner[mod(c - dir)], ch = chars[v[V.TEAM0 + H]];
    s.owner[c] = H; if (R.expandEat || !s.mem[c]) { for (let a = 0; a < 4; a++) s.attr[c*4+a] = ch.attr[a]; s.mem[c] = 1; }
    s.owner[nj] = 3; v[V.J0 + j] = nj; s.jcount[nj] = 0; s.jmask[nj] = 0; lg(s, '推交界：交界 ' + c + '→' + nj);
  }
  function diverse(s) { let m = 0; for (let j = 0; j < 3; j++) { const i = reactionIdx(s, s.v[V.J0 + j]); if (i < 0 || (m & (1 << i))) return false; m |= 1 << i; } return true; } // P3
  const endBonus = s => (pushOn(s) && R.pushDiv && diverse(s)) ? 1 : 0;
  function grantEndBonus(s) { const v = s.v; if (v[V.ENDB]) return 0; v[V.ENDB] = 1; const b = endBonus(s); if (b) { v[V.LIGHT] += b; if (s.stats) s.stats.divBonus++; lg(s, '三個交界反應都不同：+1 光'); } return b; }
  function spendAct(s, ch) {
    const v = s.v; if (s.stats) s.stats.lightTotal += v[V.LIGHT];
    for (let g = 0; g < 60; g++) {
      const a = ch.spendAct(s); if (a < 0) break;
      if (a < 2) { if (v[V.BL_COUNT] <= 0 || (v[V.LIGHT] <= 0 && v[V.FREE] <= 0)) break; if (v[V.FREE] > 0) v[V.FREE]--; else v[V.LIGHT]--; repairEnd(s, a); }
      else { const j = (a - 2) >> 1, dir = ((a - 2) & 1) ? -1 : 1; if (v[V.LIGHT] < R.pushCost || !canPush(s, j, dir)) break; v[V.LIGHT] -= R.pushCost; pushJunction(s, j, dir); if (s.stats) { s.stats.pushes++; s.stats.pushLight += R.pushCost; } }
    }
    v[V.LIGHT] = 0; v[V.FREE] = 0;
  }
  function spend(s, ch) {
    const v = s.v;
    if (ch && ch.spendAct && pushOn(s)) return spendAct(s, ch);
    while (v[V.BL_COUNT] > 0 && (v[V.LIGHT] > 0 || v[V.FREE] > 0)) {
      const e = ch && ch.spendEnd ? ch.spendEnd(s) : greedyEnd(s);
      if (v[V.FREE] > 0) v[V.FREE]--; else v[V.LIGHT]--; repairEnd(s, e);
    }
    v[V.LIGHT] = 0; v[V.FREE] = 0;
  }
  function greedyEnd(s) { // 修端點那格屬於隊伍世界的那端；平手順時針
    const wc = s.owner[s.v[V.BL_CW]] < 3, wa = s.owner[s.v[V.BL_CCW]] < 3;
    return (!wc && wa) ? 1 : 0;
  }
  function growEvent(s) {
    const v = s.v; const count = v[V.BL_COUNT];
    let end = count === 0 ? 0 : v[V.BL_NEXT];
    if (R.blankNear && count > 0) { // V3：往離玩家較近的那端長，等距照輪流
      const dd = (a, b) => { const d = Math.abs(a - b); return Math.min(d, N - d); };
      const dc = dd(v[V.POS], mod(v[V.BL_CW] + 1)), dw = dd(v[V.POS], mod(v[V.BL_CCW] - 1));
      if (dc < dw) end = 0; else if (dw < dc) end = 1;
    }
    const target = count === 0 ? v[V.BL_O] : (end === 0 ? mod(v[V.BL_CW] + 1) : mod(v[V.BL_CCW] - 1));
    let skip = false;
    if (v[V.GUARD] > 0 && s.owner[target] === v[V.GUARD] - 1) { v[V.GUARD] = 0; skip = true; }
    else if (count === 0) { if (v[V.SKIP_CW] > 0) { v[V.SKIP_CW]--; skip = true; } else if (v[V.SKIP_CCW] > 0) { v[V.SKIP_CCW]--; skip = true; } else if (v[V.SKIP_ANY] > 0) { v[V.SKIP_ANY]--; skip = true; } }
    else if (end === 0 && v[V.SKIP_CW] > 0) { v[V.SKIP_CW]--; skip = true; }
    else if (end === 1 && v[V.SKIP_CCW] > 0) { v[V.SKIP_CCW]--; skip = true; }
    else if (v[V.SKIP_ANY] > 0) { v[V.SKIP_ANY]--; skip = true; }
    if (skip) { if (count > 0) v[V.BL_NEXT] ^= 1; return; }
    if (s.blank[target]) { v[V.STATUS] = 2; v[V.BL_COUNT] = N; return; }
    s.blank[target] = 1;
    if (count === 0) { v[V.BL_COUNT] = 1; v[V.BL_CW] = target; v[V.BL_CCW] = target; v[V.BL_NEXT] = 0; }
    else { v[V.BL_COUNT]++; if (end === 0) v[V.BL_CW] = target; else v[V.BL_CCW] = target; v[V.BL_NEXT] ^= 1; }
    if (v[V.BL_COUNT] >= R.loseAt) v[V.STATUS] = 2;
  }
  // 每階三幕的每回合生長速度（content.json rules.tiers[k].rates，可小數）。累加器取整：第 t 回合長 floor(Σ速度×100 /100) 的增量。
  const TIER_CUM = {}; (function () {
    const T = R.acts * R.turnsPerAct;
    for (const k of Object.keys(R.tiers)) { const rt = R.tiers[k].rates; const cum = [0]; for (let t = 1; t <= T; t++) cum.push(cum[t - 1] + Math.round(rt[((t - 1) / R.turnsPerAct) | 0] * 100)); TIER_CUM[k] = cum; }
  })();
  function growthThisTurn(s) { const cum = TIER_CUM[s.v[V.TIER]], t = s.v[V.TURN]; return Math.floor(cum[t] / 100) - Math.floor(cum[t - 1] / 100); }
  function grow(s) { const v = s.v, n = growthThisTurn(s); for (let i = 0; i < n && v[V.STATUS] === 0; i++) { v[V.EVENTS]++; growEvent(s); } }
  function evalEnd(s, ch) { spend(s, ch); grow(s); return s.v[V.STATUS] === 2 ? N + 1 : s.v[V.BL_COUNT]; } // bot7 用

  // --- 擴張（融合版）
  function sizeOf(s, sl) { let n = 0; for (let c = 0; c < N; c++) if (s.owner[c] === sl) n++; return n; }
  function blankIn(s, sl) { let n = 0; for (let c = 0; c < N; c++) if (s.owner[c] === sl && s.blank[c]) n++; return n; }
  function vitality(s, sl) { return s.v[V.TRIG0 + sl] + s.v[V.CHG0 + sl] - blankIn(s, sl); }
  function expansionPlan(s) {
    const vit = [0, 1, 2].map(i => vitality(s, i)); const mx = Math.max(...vit), mn = Math.min(...vit);
    if (vit.filter(x => x === mx).length !== 1 || vit.filter(x => x === mn).length !== 1) return null;
    const H = vit.indexOf(mx), L = vit.indexOf(mn); if (H === L || sizeOf(s, L) < 2) return null;
    let p, dirc; if ((H + 1) % 3 === L) { p = H; dirc = 1; } else { p = L; dirc = -1; }
    return {H, L, p, dirc, vit};
  }
  function expand(s) {
    const pl = expansionPlan(s); let done = false;
    if (pl) {
      const v = s.v; const ch = chars[v[V.TEAM0 + pl.H]]; const steps = R.expand2 ? 2 : 1; // F1：每次 2 格，下限仍 1 格
      for (let k = 0; k < steps; k++) {
        if (k > 0 && sizeOf(s, pl.L) < 2) break;
        const j = v[V.J0 + pl.p], nj = mod(j + pl.dirc);
        s.owner[j] = pl.H; if (R.expandEat || !s.mem[j]) { for (let a = 0; a < 4; a++) s.attr[j*4+a] = ch.attr[a]; s.mem[j] = 1; } // F3：被吃掉的格子一律改成擴張方預設值
        s.owner[nj] = 3; v[V.J0 + pl.p] = nj; s.jcount[nj] = 0; s.jmask[nj] = 0; done = true; if (s.stats) s.stats.expansions++;
      }
    }
    for (let i = 0; i < 3; i++) { s.v[V.TRIG0 + i] = 0; s.v[V.CHG0 + i] = 0; }
    return done;
  }
  function endTurn(s, ch) {
    const v = s.v;
    for (let i = 0; i < v[V.HAND_LEN]; i++) s.disc[v[V.DISC_LEN]++] = s.hand[i]; v[V.HAND_LEN] = 0;
    grantEndBonus(s); spend(s, ch); grow(s); if (v[V.STATUS] !== 0) return;
    const t = v[V.TURN];
    if (t % R.turnsPerAct === 0) {
      s.jcount.fill(0); s.jmask.fill(0); // V1／R2 幕末重置
      if (t === R.acts * R.turnsPerAct) v[V.STATUS] = v[V.BL_COUNT] <= R.winAtMost ? 1 : 2;
      else { if (v[V.MODE] === 1 && !R.pushJ) expand(s); else for (let i = 0; i < 3; i++) { v[V.TRIG0 + i] = 0; v[V.CHG0 + i] = 0; } v[V.DRAFT] = 1; }
    } else if (R.expandEvery && v[V.MODE] === 1 && !R.pushJ && t % R.expandEvery === 0) expand(s); // F2：幕中也結算
  }
  function draftOffer(s) {
    const pool = []; for (let sl = 0; sl < 3; sl++) for (const id of chars[s.v[V.TEAM0 + sl]].pool) pool.push(id);
    const out = []; while (out.length < R.draftOffer) { const i = (rnd(s) * pool.length) | 0; out.push(pool[i]); pool.splice(i, 1); } return out;
  }
  // choice: -1 不要；>=0 加入該牌；<=-2 刪掉牌 (-2-id)
  function applyDraft(s, choice) {
    const v = s.v; v[V.DRAFT] = 0;
    if (choice >= 0) s.disc[v[V.DISC_LEN]++] = choice;
    else if (choice <= -2) { const id = -2 - choice; for (let i = 0; i < v[V.DISC_LEN]; i++) if (s.disc[i] === id) { s.disc[i] = s.disc[--v[V.DISC_LEN]]; return; } for (let i = 0; i < v[V.DRAW_LEN]; i++) if (s.draw[i] === id) { s.draw[i] = s.draw[--v[V.DRAW_LEN]]; return; } }
  }
  const playBuf = new Int32Array(128);
  function runGame(s, cfg, bot) {
    reset(s, cfg); const v = s.v;
    while (v[V.STATUS] === 0) {
      startTurn(s);
      for (let k = 0; k < R.playsPerTurn; k++) { if (!legalPlays(s, playBuf)) break; applyPlay(s, bot.choosePlay(s), bot); }
      endTurn(s, bot);
      if (v[V.STATUS] === 0 && v[V.DRAFT]) applyDraft(s, bot.draft(s, draftOffer(s)));
    }
    return v[V.STATUS] === 1;
  }
  function newStats() { return {react: new Float64Array(rxNames.length), passive: new Float64Array(chars.length), expansions: 0, cur: 0, pushes: 0, pushLight: 0, lightTotal: 0, divBonus: 0}; }
  const defaultTeam = () => (R.r3 && R.r3Team ? R.r3Team.slice() : [0, 1, 2]);

  return {V, OPS, content, N, R, cards, chars, cardIdx, rxNames, rxText, makeState, copyState, reset, setSkin, startTurn, legalPlays, landing, playSteps, applyPlay, previewPlay,
    repairEnd, spend, greedyEnd, growEvent, grow, growthThisTurn, evalEnd, endTurn, expand, expansionPlan, vitality, sizeOf, blankIn, draftOffer, applyDraft, runGame,
    defaultPick, defaultTeam, pushOn, canPush, pushJunction, diverse, endBonus, grantEndBonus, potential, reactionIdx, land, rnd, rndB, newStats, mod, bonusMax, isWorldLive, drawCard,
    reactionLight: () => RXL};
}
return {create};
});
