-- 舊 Supabase 排行榜（2026-11-16～12-23 的成績，只讀）關掉兩個洞：
--   1. 任何人都讀得到玩家原本的裝置代碼 → 排行榜改回公開代碼，算式同 src/worker.js 的 publicCode()
--   2. 任何人都還能往舊表塞成績 → 收掉寫入權限（官網 2026-12-23 起只寫 ohl-api）
-- 在 Supabase 後台 SQL Editor 執行，重跑也安全。官網（crossroad/js/board.js）要先更新再跑。
-- 成績一筆都不刪。跑完之後 scripts/export-supabase-scores.mjs 讀不到舊表，要搬資料請從後台匯出。
begin;
create or replace view public.leaderboard as
  select distinct on (game, device) game, name, score,
         'p_' || left(encode(sha256(convert_to('ohl-board:' || device, 'UTF8')), 'hex'), 24) as device,
         created_at
  from public.scores
  order by game, device, score desc, created_at;
revoke all on public.leaderboard from anon, authenticated;
grant select on public.leaderboard to anon, authenticated;
drop policy if exists "scores read" on public.scores;
drop policy if exists "scores insert" on public.scores;
revoke all on public.scores from anon, authenticated;
commit;

-- 要還原：
-- create policy "scores read" on public.scores for select using (true);
-- create policy "scores insert" on public.scores for insert with check (true);
-- grant select, insert on public.scores to anon, authenticated;
-- create or replace view public.leaderboard as
--   select distinct on (game, device) game, name, score, device, created_at
--   from public.scores order by game, device, score desc, created_at;
