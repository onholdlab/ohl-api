(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ArchBots = factory();
})(typeof self !== 'undefined' ? self : this, function () {
'use strict';
// 7 種打法（內容檔第四節）。平手：步數小的、再順時針、再列舉順序（內容檔第六節 9）
function create(E, opts) {
  opts = opts || {};
  const V = E.V;
  const buf = new Int32Array(128), buf1 = new Int32Array(128), buf2 = new Int32Array(128);
  const scratch = E.makeState(), t1 = E.makeState(), t2 = E.makeState();

  function best(s, filter, key) {
    const n = E.legalPlays(s, buf); let bp = -1, bk = 0, bs = 0, bd = 0;
    for (let i = 0; i < n; i++) {
      const p = buf[i]; if (filter && !filter(s, p)) continue;
      const k = key(s, p), st = E.playSteps(s, p), d = (p >> 3) & 1;
      if (bp < 0 || k > bk || (k === bk && (st < bs || (st === bs && d < bd)))) { bp = p; bk = k; bs = st; bd = d; }
    }
    if (bp < 0) bp = buf[0]; return bp;
  }
  function forwardPlay(s) { // 前進派：順時針、先打步數大的、能多走就多走
    const bm = E.bonusMax(s);
    const f = (s, p) => { const c = E.cards[s.hand[p & 7]]; return c.jump || ((((p >> 3) & 1) === 0) && ((p >> 4) & 15) === bm); };
    const k = (s, p) => { const c = E.cards[s.hand[p & 7]]; if (c.jump) return -100 - E.mod(E.landing(s, p) - s.v[V.POS]); return c.steps; };
    // 步數大者先；同分取列舉順序（平手規則在 best 內：步數小者優先只在同分時）
    return bestMax(s, f, k);
  }
  function bestMax(s, filter, key) { // 前進派用：key 相同取第一個
    const n = E.legalPlays(s, buf); let bp = -1, bk = -1e9;
    for (let i = 0; i < n; i++) { const p = buf[i]; if (!filter(s, p)) continue; const k = key(s, p); if (k > bk) { bk = k; bp = p; } }
    return bp < 0 ? buf[0] : bp;
  }
  const spendCW = () => 0;
  const spendRandom = s => (E.rndB(s) < 0.5 ? 0 : 1);
  function draftValue(s, offer) { let b = -1, bv = 0; for (const id of offer) if (E.cards[id].aiValue > bv) { bv = E.cards[id].aiValue; b = id; } return b; }
  function draftRandom(s, offer) { const r = (E.rndB(s) * (offer.length + 1)) | 0; return r === offer.length ? -1 : offer[r]; }

  function mk(name, choosePlay, extra) {
    return Object.assign({name, choosePlay, pick: E.defaultPick, spendEnd: E.greedyEnd, draft: draftValue}, extra || {});
  }
  const bots = {};
  bots[1] = mk('前進派', forwardPlay);
  bots[2] = mk('守家派', s => best(s, null, (s, p) => s.owner[E.landing(s, p)] < 3 ? 1 : 0));
  bots[3] = mk('追交界', s => best(s, null, (s, p) => { const c = E.landing(s, p); if (s.owner[c] !== 3) return 0; return E.reactionIdx(s, c) >= 0 ? 2 : 1; }));
  function mkPreview(spend) { return mk('只看預覽', s => best(s, null, (s, p) => E.previewPlay(s, p, scratch).light), {spendEnd: spend}); }
  bots[4] = mkPreview(E.greedyEnd);
  bots[5] = mk('單端修', forwardPlay, {spendEnd: spendCW});
  bots[6] = mk('隨機', s => { const n = E.legalPlays(s, buf); return buf[(E.rndB(s) * n) | 0]; }, {pick: (s, kind, o) => (E.rndB(s) * o.length) | 0, spendEnd: spendRandom, draft: draftRandom});
  bots[8] = mk('會想（舊：本回合貪婪花光）', function (s) {
    const n1 = E.legalPlays(s, buf1); let bp = buf1[0], bc = 1e9, bpot = -1;
    for (let i = 0; i < n1; i++) {
      E.copyState(t1, s); E.applyPlay(t1, buf1[i], bots[8]);
      const n2 = E.legalPlays(t1, buf2);
      if (t1.v[V.PLAYS] >= E.R.playsPerTurn || n2 === 0) { // 只剩這一張
        E.copyState(t2, t1); const pot = E.potential(t2); const c = E.evalEnd(t2, bots[8]);
        if (c < bc || (c === bc && pot > bpot)) { bc = c; bpot = pot; bp = buf1[i]; } continue;
      }
      for (let j = 0; j < n2; j++) {
        E.copyState(t2, t1); E.applyPlay(t2, buf2[j], bots[8]); const pot = E.potential(t2); const c = E.evalEnd(t2, bots[8]);
        if (c < bc || (c === bc && pot > bpot)) { bc = c; bpot = pot; bp = buf1[i]; }
      }
    }
    return bp;
  });
  // 第二張：同樣的搜尋，但第一張已打完——choosePlay 在 PLAYS===1 時只搜一層
  const orig7 = bots[8].choosePlay;
  bots[8].choosePlay = function (s) {
    if (s.v[V.PLAYS] === 0) return orig7(s);
    const n = E.legalPlays(s, buf2); let bp = buf2[0], bc = 1e9, bpot = -1;
    for (let j = 0; j < n; j++) { E.copyState(t2, s); E.applyPlay(t2, buf2[j], bots[8]); const pot = E.potential(t2); const c = E.evalEnd(t2, bots[8]); if (c < bc || (c === bc && pot > bpot)) { bc = c; bpot = pot; bp = buf2[j]; } }
    return bp;
  };
  // ---- 會想 v2（第 2 輪）：看本回合兩張牌＋花光的所有組合；以「回合結束空白格數 − 0.5 × 本回合為下回合拉大的屬性落差總和」最小為準
  const t3 = E.makeState(); let turnGap = [0, 0, 0];
  function gapOf(s, j) { const c = s.v[V.J0 + j], l = E.mod(c - 1), r = E.mod(c + 1); return Math.abs(s.attr[l*4] - s.attr[r*4]) + Math.abs(s.attr[l*4+1] - s.attr[r*4+1]); }
  function gapInc(s) { let g = 0; for (let j = 0; j < 3; j++) g += Math.max(0, gapOf(s, j) - turnGap[j]); return g; }
  function spendPlan(s, k) { // 先修 k 次順時針端，其餘逆時針端
    let u = s.v[V.LIGHT] + s.v[V.FREE], i = 0;
    while (u-- > 0 && s.v[V.BL_COUNT] > 0) { E.repairEnd(s, i < k ? 0 : 1); i++; }
    s.v[V.LIGHT] = 0; s.v[V.FREE] = 0;
  }
  let evalLeaf2 = null;
  const evalLeaf = (s) => { // 回傳 [cost, tie]；窮舉花光的順／逆分法
    const gi = gapInc(s), u = Math.min(s.v[V.LIGHT] + s.v[V.FREE], s.v[V.BL_COUNT]);
    let bc = 1e9, bt = -1;
    for (let k = 0; k <= u; k++) {
      E.copyState(t3, s); spendPlan(t3, k); const pot = E.potential(t3); E.grow(t3);
      const c = (t3.v[V.STATUS] === 2 ? 1000 : t3.v[V.BL_COUNT]) - 0.5 * gi;
      if (c < bc || (c === bc && pot > bt)) { bc = c; bt = pot; }
    }
    return [bc, bt];
  };
  function search7(s, first) {
    if (first) for (let j = 0; j < 3; j++) turnGap[j] = gapOf(s, j);
    const n1 = E.legalPlays(s, buf1); let bp = buf1[0], bc = 1e9, bt = -1;
    const consider = (p, st) => { const r = evalLeaf2 ? evalLeaf2(st) : evalLeaf(st); if (r[0] < bc || (r[0] === bc && r[1] > bt)) { bc = r[0]; bt = r[1]; bp = p; } };
    for (let i = 0; i < n1; i++) {
      E.copyState(t1, s); E.applyPlay(t1, buf1[i], bots[7]);
      if (!first || t1.v[V.STATUS] !== 0) { consider(buf1[i], t1); continue; }
      const n2 = E.legalPlays(t1, buf2);
      if (t1.v[V.PLAYS] >= E.R.playsPerTurn || n2 === 0) { consider(buf1[i], t1); continue; }
      for (let j = 0; j < n2; j++) { E.copyState(t2, t1); E.applyPlay(t2, buf2[j], bots[7]); consider(buf1[i], t2); }
    }
    return bp;
  }
  bots[7] = mk('會想', s => search7(s, s.v[V.PLAYS] === 0), {spendEnd: function (s) {
    const u = Math.min(s.v[V.LIGHT] + s.v[V.FREE], s.v[V.BL_COUNT]); let bk = 0, bc = 1e9, bt = -1;
    const pref = E.greedyEnd(s) === 0 ? u : 0; // 平手偏向貪婪端
    for (let k = 0; k <= u; k++) {
      E.copyState(t3, s); spendPlan(t3, k); const pot = E.potential(t3); E.grow(t3);
      const c = t3.v[V.STATUS] === 2 ? 1000 : t3.v[V.BL_COUNT];
      if (c < bc || (c === bc && (pot > bt || (pot === bt && Math.abs(k - pref) < Math.abs(bk - pref))))) { bc = c; bt = pot; bk = k; }
    }
    return bk > 0 ? 0 : 1;
  }});
  // ---- 第 5 輪：推交界（P1～P4）。act 編碼見 engine.js
  const R = E.R, LAM = opts.lam !== undefined ? opts.lam : 0.3, NU2 = opts.nu2 !== undefined ? opts.nu2 : 0.3, NU3 = opts.nu3 !== undefined ? opts.nu3 : 0.5;
  const pushAct = (j, dir) => 2 + j * 2 + (dir > 0 ? 0 : 1);
  // bot6b 直覺推交界派：打法同「只看預覽」；修空白優先，光有多（扣掉把空白全修完還剩 ≥ 推交界成本）就把自己最大的世界推大（推進比較大的鄰世界）
  bots['6b'] = mk('直覺推交界', bots[4].choosePlay, {spendEnd: E.greedyEnd, spendAct: function (s) {
    const v = s.v, cost = R.pushCost;
    if (v[V.LIGHT] >= cost && v[V.LIGHT] - v[V.BL_COUNT] >= cost) {
      const sz = [0, 1, 2].map(i => E.sizeOf(s, i)); let L = 0; for (let i = 1; i < 3; i++) if (sz[i] > sz[L]) L = i;
      const cand = [[L, 1, (L + 1) % 3], [(L + 2) % 3, -1, (L + 2) % 3]].filter(c => E.canPush(s, c[0], c[1]));
      if (cand.length) { cand.sort((a, b) => sz[b[2]] - sz[a[2]]); return pushAct(cand[0][0], cand[0][1]); }
    }
    if (v[V.BL_COUNT] > 0 && v[V.LIGHT] + v[V.FREE] > 0) return E.greedyEnd(s);
    return -1;
  }});
  // bot7 的推交界搜尋：回合末的光 L（含 P3 獎勵）可分成「推 p 次（p≤pmax，每次選交界與方向）＋修空白（順時針端 k 次、其餘逆時針端）」，窮舉；
  // 評估＝(下回合生長後空白格數) − 0.5×拉大的交界落差 − LAM×(修完後三交界潛在光) − NU2×(P2 大世界被動加成總和) − NU3×(P3 三交界反應全異)；越小越好
  const t4 = [E.makeState(), E.makeState()];
  const sizeBonus = s => { let b = 0; for (let i = 0; i < 3; i++) b += Math.max(0, Math.floor((E.sizeOf(s, i) - 8) / 2)); return b; };
  function bestSplit(st, L) { // 回傳 [cost, tie, k, u]
    const gi = gapInc(st), u = Math.min(L + st.v[V.FREE], st.v[V.BL_COUNT]); let bc = 1e9, bt = -1, bk = 0;
    for (let k = 0; k <= u; k++) {
      E.copyState(t3, st); t3.v[V.LIGHT] = L; spendPlan(t3, k); const pot = E.potential(t3);
      const dv = (R.pushDiv && E.diverse(t3)) ? 1 : 0, sb = R.pushSize ? sizeBonus(t3) : 0;
      E.grow(t3); const c = (t3.v[V.STATUS] === 2 ? 1000 : t3.v[V.BL_COUNT]) - 0.5 * gi - LAM * pot - NU2 * sb - NU3 * dv;
      if (c < bc || (c === bc && pot > bt)) { bc = c; bt = pot; bk = k; }
    }
    return [bc, bt, bk, u];
  }
  function planP(s, L0, pmax) { // 回傳 {c, t, act}
    let best = {c: 1e9, t: -1, act: -1};
    const rec = (st, L, depth, first) => {
      const r = bestSplit(st, L);
      if (r[0] < best.c || (r[0] === best.c && r[1] > best.t)) { best = {c: r[0], t: r[1], act: first >= 0 ? first : (r[3] > 0 ? (r[2] > 0 ? 0 : 1) : -1)}; }
      if (depth >= pmax || L < R.pushCost) return;
      for (let j = 0; j < 3; j++) for (const dir of [1, -1]) {
        if (!E.canPush(st, j, dir)) continue;
        const nx = t4[depth]; E.copyState(nx, st); E.pushJunction(nx, j, dir);
        rec(nx, L - R.pushCost, depth + 1, first >= 0 ? first : pushAct(j, dir));
      }
    };
    rec(s, L0, 0, -1); return best;
  }
  const evalLeafBase = evalLeaf;
  const evalLeafP = s => { const L0 = s.v[V.LIGHT] + E.endBonus(s); const b = planP(s, L0, L0 >= R.pushCost ? 1 : 0); return [b.c, b.t]; };
  evalLeaf2 = s => (E.pushOn(s) ? evalLeafP(s) : evalLeafBase(s));
  bots[7].spendAct = function (s) { const L = s.v[V.LIGHT]; return planP(s, L, Math.min(2, Math.floor(L / R.pushCost))).act; };
  bots.previewWithSpend = spend => mkPreview(spend);
  // 選端影響用：多格花光時選「讓更多己方世界格回來」的分法（前瞻；平手順時針）
  bots.spendWorldGain = function (s) {
    const u = Math.min(s.v[V.LIGHT] + s.v[V.FREE], s.v[V.BL_COUNT]); let bk = 0, bw = -1;
    for (let k = u; k >= 0; k--) {
      E.copyState(t3, s); let i = 0, w = 0, uu = u;
      while (uu-- > 0 && t3.v[V.BL_COUNT] > 0) { const e = i < k ? 0 : 1; const c = e === 0 ? t3.v[V.BL_CW] : t3.v[V.BL_CCW]; if (t3.owner[c] < 3) w++; E.repairEnd(t3, e); i++; }
      if (w > bw) { bw = w; bk = k; }
    }
    return bk > 0 ? 0 : 1;
  };
  bots.spendRandom = spendRandom; bots.greedyEnd = E.greedyEnd;
  return bots;
}
return {create};
});
