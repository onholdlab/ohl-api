# 原型牌抽卡遊戲｜最小後端設計與執行規格

2026-12-12 · 獨立 Worker、獨立 D1，與共用 ohl-api 同 repo。避免匿名計分路徑及既有部署碰到角色資產。僅本機驗證，不開放收費。

## 來源與決策

依 [專案書](https://github.com/onholdlab/rules/blob/daily/2026-12-12/library/books/projects/archetype-gacha.md) 第 29、36 條，角色可自由翻面、空白格不觸發。依本次需求翻面僅影響顯示。保留 A 與融合，百分位僅為 Claude 提案。參照 [藍圖 v3](https://github.com/onholdlab/rules/blob/daily/2026-12-12/library/data/ideation/2026-12-12-archetype-gacha-blueprint-v3.md) 與 [infra](https://github.com/onholdlab/rules/blob/daily/2026-12-12/library/books/infra.md)。執行以 [原型](https://github.com/onholdlab/rules/tree/daily/2026-12-12/library/data/experiments/2026-12-12-archetype-gacha-proto) 為準，尤其生長速度採 content 的八階表，與藍圖早期數字有差異。第五輪固定於 [bfbbc01](https://github.com/onholdlab/rules/commit/bfbbc0154301b3362a06e3f5a9a05b086f5d1f7e)，前版為 930ad101-1db645df。角色以字串 ID 持久化，重跑才轉該版本索引。

## API 與文字流程圖

同源 HTTPS 或原生 App，JSON ≤16 KiB。除公開機率外均用 Authorization Bearer。400 輸入或重播錯誤，401 無有效 session，409 資源或版本衝突，429 過快。所有數字、獎勵、活動日期皆為測試假設。

|方法與路徑|輸入 → 行為|
|---|---|
|GET /me|帳號 → 角色與 face、收藏、票、保底|
|POST /face|hero, face（M/F）→ 已擁有角色免費切換，最後寫入生效|
|GET /odds|公開活動及逐項百分比，登入附當抽機率與序號|
|POST /draw|event, seq，Idempotency-Key（UUID）→ 每次一票，回原收據或新結果|
|POST /start|team（三位不同且擁有，順序固定）, mode（0 A / 1 融合）, tier（1–8）→ 伺服器發 uint32 seed 及版本，有效兩小時|
|POST /finish|seed, team, mode, tier, log → 一次性結算勝或敗，僅勝局算通關|

身分提供者驗證 → 可信端 provision 建檔／簽發隨機 256 bit token → D1 只存 SHA-256 與到期時間 → 每請求查驗。無公開註冊、發票或資產覆寫 API。正式接 OIDC + PKCE，核對 issuer、audience、nonce，綁定穩定 subject。裝置用系統安全儲存，網頁只放記憶體，敏感操作重新驗證與 MFA，失竊刪除該帳號全部 sessions、通知與復原。上線另設邊緣 IP／帳號限流及異常警報，防多帳號與無效重播耗用。

展示機率 → 玩家確認 → 核對活動、票、序號、冷卻與保底 → Web Crypto 無偏整數取樣 → 單一 INSERT 觸發器原子扣票、發角色或重複收藏、更新保底 → 回收據。並發同序號僅一筆成功，重送相同 key 不再扣款。原型贈 20 票，預設旅人、商人、守門人，另保留可用的隱士，預設 M。魔術師 5%、守門人 45%、信使 50%，連九次未中魔術師後下抽 100/0/0，中即重置。單池無跨池繼承。每帳號每秒最多一抽。改表須換活動 ID 並遷移序號與保底。

開局 → 伺服器綁帳號與參數 → 客戶端逐步記錄 → 伺服器依 runGame 回呼順序消耗 log → 逐步檢查合法集合、幕間增刪、修復方向 → 核對末筆終局摘要 → 條件更新未結局。log 為二元組陣列，play 用引擎編碼，edits/end/whirl/spend 用選項索引，draft 用牌 ID、-1 跳過或 -2-ID 刪牌，最後 ["result",[狀態,回合,空白數]]。任何漏步、多步或不一致都拒收。摘要只供比對，通關由引擎判定。可證明路徑合法，無法證明真人遊玩或排除離線找解、換種子。無局內逐步上傳。

## D1 資料表

測試池按 UTC 自然月切分紀錄，截止為次月一日 00:00（不含）。同一池每月活動編號不同，保底與序號連續，跨月須重讀機率。正式投放如換池應明訂轉換政策。正式環境須確保每期確實結束，若活動持續應延長保護。

|表|鍵與用途|
|---|---|
|accounts|uid，heroes JSON（id → face）、collection JSON（牌組外收藏數量）、票、保底、抽次、最近抽取時間|
|sessions|token 雜湊 → uid、期限|
|draws|uid + key、唯一 uid + seq，活動、時間、機率快照、取樣、獎品、保底與票數，禁止更新和提前刪除|
|runs|uid + seed，規則版、配置、有效期、操作與結算狀態，勝敗分存狀態值|
|percentile_bins|預留賽季、版本、模式、難度、指標、桶與人數。未寫入、無排行 API。|
|event_unfreeze_audit|每次解除凍結保留流水號、活動代號、變更前後狀態及 UTC 毫秒時間。由資料庫觸發器寫入，不含操作人。|

### 排行榜上線前提

目前不做排行榜。依 Claude 的設計決定，未來每期只取每人第一次完成的局，或採計含敗局的勝率。首局不論勝敗都不能被後續成績取代。勝率以勝局除以全部結算局，含敗局、被新局取代與逾期記敗，須達該期公布的最低局數才列入。採用哪種指標及最低局數留待推出前確定。

排行榜上線前必須完成每回合承諾與揭露。排名局不下發能預知整局的 seed。伺服器以專用祕鑰和固定編碼的局號、回合號計算 `HMAC(secret, run, t)`，先公布該值的雜湊。玩家鎖定本回合操作後才取得該值，驗證承諾並據此產生該步隨機結果。伺服器按順序持久化操作與揭露，每回合同一操作可重試取得原回應，不允許改選。最終驗證必須能按回合重播。仍須防自動化操作。

代價是每回合都依賴連線，18 回合約需 18 次操作往返（下一回合承諾可隨回應附帶），增加延遲、請求、儲存、祕鑰管理及斷線復原成本。現有一次上傳的成本估算不適用於排名局。

## 合規對照與上線條件

|官方原文（本次查核）|實作與責任|
|---|---|
|[Apple App Review Guidelines 3.1.1](https://developer.apple.com/app-store/review/guidelines/#in-app-purchase)|付費取得隨機虛擬物前揭露各類機率。採更細的逐角色表，購票及抽取確認前均展示一般、保底、個人當次、重複處理及費用，序號過期重新確認。|
|[數發部應記載事項壹六（四）](https://law.moda.gov.tw/LawContent.aspx?id=GL000018)（111/8/10 修正，[112/1/1 生效](https://gazette2.nat.gov.tw/EG_FileManager/eguploadpub/eg028150/ch04/type1/gov31/num5/Eg.htm)）|直接或間接、部分或全部付費都涵蓋。官網首頁、登入頁或購買頁，另含遊戲套件包裝（如有），載明活動、獎項、中獎機率百分比、中獎資訊及提示。選購買頁與官網首頁同步顯示 /odds，抽後出收據。|
|[行政院所載契約範本第九條第三項](https://www.ey.gov.tw/File/5B529FA70DF20494) |180 日見範本，壹六本文未列此期限。依需求維持真實完整到活動結束後至少 180 日，所有抽取均留存，非從抽取日算。依 events 展延並保護所有舊紀錄，常駐池無截止不得清除。|
|[壹七、九](https://law.moda.gov.tw/LawContent.aspx?id=GL000018)|契約終止後帳號及附隨紀錄、個人遊戲歷程各有至少 30 日要求，查詢另有七日提供規則。保留較長者，爭議凍結。|

此骨架不自動清除。上線前另做前端揭露驗收、IAP 交易伺服器驗單與唯一交易帳本、退款、客服查詢、個資期限與銷毀流程、限制 DBA 權限、異地不可改備份與每日對帳還原演練。觸發器無法防管理員改 schema。API 本身不能證明畫面已揭露，亦未涵蓋完整契約審查。

## 月成本假設（美元）

[Workers Standard](https://developers.cloudflare.com/workers/platform/pricing/) 每月 5 美元含 10M 請求、30M CPU ms，超額每 M 分別 0.30、0.02。[D1 Paid](https://developers.cloudflare.com/d1/platform/pricing/) 含讀 25B、寫 50M、5 GB，超額每 M 讀 0.001、寫 1，每 GB 月 0.75。索引計入。按整個帳戶獨用額度，30 天、每 DAU 日 3 局、1 抽、1 查存檔、1 查機率、1 翻面，共 10 請求、20 CPU ms、100 讀、25 寫（含索引與清理預算）。容量按穩態每人 400 KB，含 3×30 局各 2 KB、每月一期最長 210 抽各 1 KB、其他 10 KB。假定固定活躍群、無爭議、已實施到期清理，實際未清理會持續增長。

|DAU|月請求 M / CPU M ms|讀 M / 寫 M|GB|Workers 含底費|D1 讀 / 寫 / 儲存|合計|
|---:|---:|---:|---:|---:|---:|---:|
|1,000|0.3 / 0.6|3 / 0.75|0.4|5|0 / 0 / 0|5|
|10,000|3 / 6|30 / 7.5|4|5|0 / 0 / 0|5|
|100,000|30 / 60|300 / 75|40|11.60|0 / 25 / 26.25|62.85|

[單庫限制](https://developers.cloudflare.com/d1/platform/limits/) Paid 10 GB，Free 500 MB。千人情境若有免費額度且峰值與 CPU 符合可為 $0。十萬人需按 uid 分片（建議至少 8 庫留餘裕，同帳號同庫），尚未實作。未計第三方登入、備份、監控、支付、稅與其他服務用量。以 D1 meta.rows_read/rows_written、實際庫大小和 Worker CPU 校準，非壓測或報價。

## 重現與量測

從 ohl-api 根目錄使用 Node 22.13+，前兩項無須安裝套件。後三行只在 archetype 目錄操作，安裝本機模擬工具，不建立遠端資源。wrangler.toml 的全零 ID 是佔位。

```sh
node --test
node archetype/bench.mjs
cd archetype
npm ci
npx wrangler deploy --dry-run --outdir .wrangler/check
node smoke.mjs
```

smoke.mjs 在暫存 D1 建表，用 provision 建立一小時 session，依序查公開與個人機率、抽取、翻面、查存檔、開局、結算。Node 測試使用記憶體 SQLite。Windows 本機應用程式控制封鎖 2026-12-08 版 workerd，實測以可執行的 2026-11-16 版搭配上述 Miniflare 通過。沒有遠端壓測或正式部署。

以下為第三輪歷史基準。Node 26.13.0、Intel Core 5 210H。每模式取 256 個滿 18 回合的種子，首三角、階 1、總選第一個合法選項、幕間跳過。預建操作後暖機 2,048 局，再計 20,000 局。包含狀態配置、合法性與終局檢查，不含錄製、JSON 解析、網路及 D1。

|模式|平均 ms|P50 ms|P95 ms|程序 CPU ms/局|
|---|---:|---:|---:|---:|
|A|0.0667|0.0658|0.0962|0.0703|
|融合|0.0665|0.0671|0.0983|0.0696|

每月九百萬局按 0.07 ms 約 63 萬 CPU ms，已包含在成本表較寬的全請求預算中。這是熱機簡單路線基準，未測最壞牌組與 Workers 計費 CPU。

### 假設補充

- 單裝置一次請求，跨裝置可同帳號多 session，無離線開局。翻面不消耗資產。收藏目前只示範重複角色計數，不含交易或自選獎勵。
- 一次結算即結束，失敗也消耗該局。若結算回應遺失，重送得到 409，未提供歷史查詢。seed 在同帳號現存紀錄內唯一，極低機率碰撞時開局失敗須重試。額外防刷開局須在上線前限流。
- 票是本機贈票。每日一抽成本是未來有持續發票時的情境。伺服器以收到完整請求時的 UTC 決定檔期。示例每月新一期且沿用同池規則，機率快照逐抽保留。若正式採常駐活動，不能套用每月結束的儲存試算。

### GET /odds 機率揭露

沿用 start、end 毫秒與 base、guaranteed 百分比。新增 utc、taiwan 各含 ISO 8601 start（含）、end（不含），以及 pityRule 的 misses、target、resetTo。一般表、保底表、保底觸發及說明均由 pool.mjs 產生。

### GET /draws 本人抽卡紀錄

必須登入。只接受 limit（預設 20，1–50）與 before（正整數序號，不含該筆），不接受 uid 或重複參數。依本人 seq 由新到舊，回傳 items 與 nextBefore（末頁 null）。每筆含 event、seq、at、hero、duplicate、當時的 probabilities、pity 與 tickets（各有 before、after）。只查尚留存的紀錄。

### 手動清理抽卡紀錄

獨立腳本 cleanup.mjs 透過 D1 查詢端點操作單一指定庫，無排程。讀取環境變數 CLOUDFLARE_ACCOUNT_ID、D1_DATABASE_ID、CLOUDFLARE_API_TOKEN。預設或 --dry-run 僅輸出符合條件的總筆數，不讀出玩家資料。明確加 --apply 才刪除，每次最多 1000 筆，輸出實刪筆數。其他參數拒絕。以資料庫 UTC 時鐘（秒精度）達到 end_ms 加 180 個完整日為準，保留原刪除觸發器，不接受外部指定日期。只有 draws 是清理對象。清除後舊收據不再可查，既有 seq 仍防止重扣。有爭議或其他延長保存義務時先凍結相關活動。

[清理腳本使用的 D1 Query API](https://developers.cloudflare.com/api/d1/methods/query/) · [十萬 DAU 分庫設計（未實作）](SHARDING.md)


## 第五輪規格

- engine.js、content.json、play-flags.json 依序以原始位元組串接求 SHA-256，版本由測試重算。後端在 create 前套用旗標，P3 推交界花 2 光。融合版花光記 spendAct，-1 結束、0/1 修復、2–7 依引擎推交界，伺服器驗證成本與方向。A 版沿用 spend。
- GET /me 回 defaultTeam，順序取自 r3Team。POST /start 缺 team 用預設隊伍，缺 mode 用融合版 1。回傳實際 team、mode、tier，結算必須照傳。原帳號不自動改資產，不足角色時須自選已擁有隊伍。
- 每帳號滾動 60 秒最多成功開 5 局，超限 429，同帳號 seed 重複 409。新局成功才將前一局記敗。兩小時到期即失效並記敗，按帳號請求補登，獨立定時處理器補登離線玩家，與抽卡紀錄清理無關。這會留下挑 seed 的敗局，無法排除離線試解。
- 版本由資料庫綁定。切換時停止舊服務寫入，只讓當時尚有效的上一版未結局進入允許清單，過期或已結算拒收。舊局全數到期後才能移除前版。
- events 以活動代號為鍵，frozen=1 時禁止清理，end_ms 僅可延後。抽取快照不改。期限取活動與快照的較晚截止再加 180 日。缺活動、截止為 NULL 或凍結一律不清。月界只切換揭露期，因保底與序號延續，主管機關可能視為同一常駐活動，故 demo-v1 各期 end_ms 預設 NULL，不能套用前述每人 210 抽的穩態成本假設。

### 切版與驗證

新庫執行完整 schema.sql。從本專案舊骨架升級時，停寫並備份後只執行從 `-- R5 CUTOVER` 開始的區段一次。舊版開局時間由原兩小時期限反推，同帳號只保留最新有效局，其餘未結算局記敗。以切版當下的 legacy_runs 清單限定前版，之後新增舊版列也不在清單內。移除舊程式前檢查清單內最大 expires 已過。每分鐘的到期處理器每次至多補登 1,000 局，未部署不會執行。客戶端到期即不能交局，不依賴定時器。

活動展延使用 UPDATE events，禁止以取代整列的方式繞過期限或凍結。常駐池的 NULL 視作無限期。事件日期是保存保護，月度揭露期仍由 pool.mjs 產生。
CI 的 archetype-d1 job 與本機使用同一份鎖檔（Wrangler 4.163.0、Miniflare 5.20261116.0-beta）。smoke.mjs 會呼叫 concurrency.mjs，在暫存 D1 並發發送同 key 與不同 key 的同序號抽卡、12 次開局及 10 次結算。這些整合測試獨立於 node --test，不在正式環境執行。

SQL 直接新增帳號時，heroes 預設旅人、商人、守門人。provision 仍另保留隱士。舊帳號 POST /start 省略 team 且缺預設角色時，回 409 與 missingHeroes 陣列（角色 ID，依預設隊伍順序），不開局。expired_draws 先找可清理活動，再以 draws(event, end_ms) 範圍查找。events.frozen 只有 1 → 0 會在同一交易新增一筆稽核紀錄。
