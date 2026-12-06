# Oturum notları / Session notes

Bu belge aegisSwarm'ın doğduğu oturumun teknik kaydı: ne bozuktu, ne düzeltildi, hangi kararlar neden alındı.
This is the technical record of the session aegisSwarm was born in: what was broken, what got fixed, and why each decision was made.

---

## <img src="../assets/flag-tr.svg" alt="Türkçe" width="24" height="16" /> Türkçe

### Başlangıç noktası

OpenCode V2.2.7 üzerinde çalışan bir kurulum: 12 eklenti, 36 MCP sunucusu, 266 ajan dosyası, 271 komut, 107 beceri. Kullanıcı TUI, GUI ve CLI'de çalışan, rol başına model atanabilen bir swarm istedi - Antigravity'nin çok ajanlı yöneticisi gibi.

Kısıtlar netti: çalışan hiçbir şey silinmeyecek, yalnızca bozuk olan onarılacak, hiçbir şey devre dışı bırakılmayacak.

### Bulunan ve düzeltilen sorunlar

#### 266 ajanın hiçbiri başlayamıyordu

Tüm ajan dosyalarında `model: anthropic/claude-*` yazıyordu ama kurulumda `anthropic` sağlayıcısı yoktu. Yani her ajan sessizce ölü bir referansa bağlıydı.

202 bozuk model satırı silindi; ajanlar artık oturumun modelini devralıyor. 77 dosyadaki V1 `permission:` haritası V2 `permissions:` listesine çevrildi (`bash`→`shell`, `task`→`subagent`, `write`→`edit`; `list`/`lsp`/`patch` düşürüldü).

#### `name:` alanı 546-1386 uyarı üretiyordu

V2 bu alanı tanımıyor. 266 dosyadan kaldırıldı. Uyarı sayısı sıfıra indi.

#### Üç eklenti yükleniyor ama hiçbir şey kaydetmiyordu

`micode`, `morph`, `opencode-conductor`. İki ayrı kök neden:

1. V2 yalnızca `index.js`'i otomatik yüklüyor; `plugins/` altında duran çıplak `.mjs` dosyaları yüklenmiyordu.
2. Eksik bağımlılıklar: `jsonc-parser`, `@morphllm/morphsdk`, `bun-pty`.

Her biri dizine çevrildi (`index.mjs` + `package.json` exports), bağımlılıklar kuruldu, `plugins/v1-bridge.mjs` yazıldı - V1 kanca fabrikasını çağırıp `hooks.tool` girdilerini `ctx.tool.transform` üzerinden yeniden kaydeden bir adaptör.

Sonuç: micode 33 araç, morph 3 araç, conductor 5 araç.

#### Sırlar `opencode.json` içindeydi

brave/tavily/shodan/jina anahtarları `~/.config/opencode/.secrets/<ad>` altına taşındı ve `{file:...}` ile referanslandı. `{env:}` çalışmadı çünkü OpenCode servisi, sonradan ayarlanan Windows kullanıcı ortam değişkenlerini görmüyor.

#### `subagent_depth` yanlış yerdeydi

V2 üst düzeyde kabul etmiyor; `experimental.subagent_depth` altına taşındı.

### Swarm neden sıfırdan yazıldı

Üç mevcut çözüm değerlendirildi ve reddedildi:

| Proje | Neden reddedildi |
|---|---|
| `opencode-swarm` (ZaxbyHub) | V1 SDK'ya (`@opencode-ai/plugin ^1.18.3`) bağımlı; kurucusu yerleşik `explore`/`general` ajanlarını devre dışı bırakıyor - kısıtı ihlal ediyor. |
| `swarm-tools` | Bun + Ollama + ayrı CLI gerektiriyor; harici çalışma zamanı bağımlılığı. |
| `opencode-workflows` | 20+ ajan kuruyor; mevcut 266 ajanın üzerine yazma riski. |

Kendi yazımız yalnızca `@opencode/plugin@2.4.5` kullanıyor ve hiçbir şeyi devre dışı bırakmıyor.

### İlk sürümde bulunan hatalar

Test sırasında çıkan gerçek hatalar:

1. **Mesaj şekli yanlış varsayılmıştı.** V2 `{ type: 'assistant', content: [...] }` döndürüyor, `{ role, parts }` değil. İlk test boş metin döndürdü.
2. **Yapılandırma kurulum anında donduruluyordu.** `cfg()` her çağrıda yeniden okumaya çevrildi; limiter sınır değişince yeniden kuruluyor.
3. **Araç adları isim alanı olmadan çıkıyordu.** Açık `aegisSwarm_` öneki eklendi.
4. **`title` eksikse `undefined` görünüyordu.** `task N` yedeği eklendi.
5. **`roles` parametresi yok sayılıyordu.** `plan(task, onlyRoles)` artık süzüyor.
6. **`session.wait` 404 dönüyordu.** Doğru rota `/api/experimental/session/{id}/wait`.
7. **Yanıt filtresi yanlıştı.** `prompt` dönen id kullanıcı mesajınınki; asistan mesajı o id'den sonra aranmalı.
8. **`directory` argümanı motora geçmiyordu.** İşçiler yanlış dizine yazıyordu.
9. **Planner tam bir ajan oturumu açıyordu.** Araçlarla uğraşıp takılıyordu ve gereksiz on binlerce token öneki ödüyordu. Stateless üretim ucuna (`/api/experimental/generate/text`) geçildi: 7.5 saniye, temiz JSON, sıfır araç yükü.
10. **Eski parti kayıtları okunamıyordu.** v1 `{ batchID, results }`, v2 `{ id, tasks }` yazıyor. `normalizeBatch` ikisini de okur.
11. **Çakışma raporu sebep göstermiyordu.** Artık çakışan yolu ve hangi görevlerin talep ettiğini listeliyor.

### İkinci turda bulunan hatalar

Sürüm düşürme ve dokümantasyon turunda API şekilleri yeniden denetlendi:

12. **Plugin `worktree.create` yanlış şema kullanıyordu.** `{ sourceDirectory, directory, branch }` gönderiyordu; gerçek `Worktree.CreateInput` `{ projectID, from, branch, directory, name }` ve yalnızca `projectID` zorunlu. Düzeltildi.
13. **Plugin `worktree.remove` `projectID` göndermiyordu.** `Worktree.RemoveInput` üç alanı da zorunlu tutuyor (`projectID`, `directory`, `force`). Düzeltildi.
14. **MCP worktree silme rotası yanlıştı.** `POST /api/worktree/remove` 404 veriyor; gerçek rota `DELETE /api/worktree`. Canlı doğrulandı: 404 → 400 "directory unavailable" (doğru hata, doğru rota).
15. **Plugin varsayılan modeli yanlış seçiyordu.** `model.list()[0]` listenin alfabetik ilkini verir (`tinsel-alpha-free`), kullanıcının seçtiği modeli değil. `model.default()` doğru cevabı verir. Bu, `model: null` bırakılan her rolü etkiliyordu.

### Üçüncü turda bulunan hatalar

Sürüm ve dil turundan sonra "kesin hatasız mı" sorusu üzerine iptal, zaman aşımı, worktree ve kalıcılık yolları tek tek test edildi:

16. **Kuyruktaki iş drain edilince parti çöküyordu.** `cancel()` kuyruğu boşaltınca kuyrukta bekleyen işin promise'ı reddediliyordu. Motor bu reddi yakalamıyordu; `Promise.all` patlıyor, `run()` hata fırlatıyor ve o ana kadar koşan işçilerin kaydı hiç yazılmıyordu. 5 işçi / sınır 3 ile üretildi: `run()` "cancelled" fırlatıyordu. Artık limiter reddi `cancelled` görev sonucuna çevriliyor.
17. **İptal edilen iş `failed` sayılıyordu.** Oturum iptal edilince gelen hata `isAbortable` kontrolünden geçmiyordu, üstelik yeniden denenebilir sayılıp `maxRetries` kadar tekrar deneniyordu. Artık iptal ayrı bir durum: `cancelled`, tekrar denemez.
18. **İptal, geri çekilme beklemesini kesmiyordu.** `delay(ms, signal)` sinyali sonradan dinliyordu; sinyal zaten abort edilmişse listener hiç tetiklenmiyor ve bekleme sonuna kadar sürüyordu. Ölçüm: 2174 ms. Düzeltmeden sonra 160 ms.
19. **`delay` ve `withDeadline` timer'ları `unref()` ediyordu.** Bekleyen tek şey o timer'sa Node süreci hiç beklemeden çıkıyordu. 300 ms'lik bir `delay` 300 ms beklemiyordu; süreç "unsettled top-level await" ile düşüyordu. Zaman aşımı ve yeniden deneme yolları fiilen çalışmıyordu.
20. **Worktree her denemede yeniden açılıyordu.** `createWorktree` deneme döngüsünün içindeydi: bir yeniden deneme hem önceki denemenin yarım düzenlemelerini atıyor hem de diske bir worktree daha bırakıyordu. Artık görev başına bir worktree, iki deneme de aynı dizinde.
21. **Pruning tek sayfada körleşiyordu.** `scan({ limit: 500 })` tek çağrıyla okunuyordu. 500'den fazla parti birikince `keepBatches` sınırı hiç uygulanmıyordu. Ölçüm: 700 kayıt, `keepBatches: 5`, temizlikten sonra 206 kayıt kaldı. Artık `next` imleci takip edilerek tüm sayfalar okunuyor; aynı senaryo 5 kayıt bırakıyor.

### Dördüncü turda bulunan hatalar

Beş kaynak dosya baştan sona okundu, her yeni düzeltme için regresyon testi yazıldı:

22. **MCP dosya deposu ilk sayfada körleşiyordu.** `makeFileStorage.scan` `limit` kadar kayıt döndürüp kesiyordu, `next` imleci hiç yoktu. Motor imleci takip ettiği için ilk 200 partiden sonra hem liste hem budama en yeni kayıtları göremez oldu. Bu, 21. hatanın plugin tarafındaki ikiziydi: aynı düzeltme iki taşımada ayrı ayrı gerekliydi. Artık `next` imleci var; 25 kayıt / limit 10 ile üç sayfa, tekrar yok.
23. **Parti dosyasına yazma atomik değildi.** `writeFileSync` doğrudan hedef dosyaya yazıyordu; yazma sırasında çökme tüm geçmişi yarım JSON'a çeviriyordu. Artık geçici dosyaya yazılıp `rename` ile taşınıyor.
24. **`cancel()` tüm motoru iptal ediyordu.** `cancelled` bayrağı motor geneliydi ve her `run()` başında sıfırlanıyordu. Önceki iptal edilmiş parti hâlâ kapanırken başlayan yeni parti bayrağı miras alıp hiç iş yapmadan `cancelled` dönüyordu; ayrıca `cancel()` yalnızca `running` haritasındaki controller'lara eriştiği için kuyrukta bekleyen işin controller'ı abort edilmiyordu. Artık iptal işçi başına: her görev kendi `AbortController`'ını bir sete kaydediyor, `cancel()` hepsini abort ediyor.
25. **Worktree açılamayınca işçi "cancelled" görünüyordu.** `createWorktree` limiter'ın içinde ve `try` dışındaydı; fırlattığı hata genel `.catch`'e düşüp `cancelled` olarak etiketleniyordu. Git deposu olmayan bir dizinde `isolateWorktrees: true` açmak "iptal edildi" diyordu, oysa iş hiç başlamamıştı. Artık `failed` ve hata metni gerçek nedeni taşıyor.
26. **`doctor` model adını iki kez yazıyordu.** `role.model` doluyken `ref` de aynı değere çözülüyor, çıktı `commandcode/deepseek/deepseek-v4.1-flash (commandcode/deepseek/deepseek-v4.1-flash)` oluyordu. Artık model verilmişse yalnızca model, verilmemişse çözülen oturum varsayılanı yazılıyor.

Bunlara ek olarak: plugin'in `aegisSwarm_run` aracı `directory` parametresini hiç sunmuyordu (MCP sunuyordu), eşitlendi. `engine.js`'de kullanılmayan `diffFiles` import'u ve re-export'u kaldırıldı. `server.js` artık yalnızca doğrudan çalıştırıldığında stdio döngüsünü açıyor, böylece depolama katmanı test edilebiliyor.

### Tasarım kararları ve gerekçeleri

#### Çekirdek taşımadan bağımsız

`createEngine({ driver, storage, log })` alır. Plugin `ctx` üzerinden, MCP sunucusu HTTP üzerinden konuşur. Aynı motor, aynı davranış. Bir taşımada düzeltilen hata diğerinde de düzelir.

#### Planner oturum açmaz

Plan üretmek için araç, geçmiş veya oturum durumu gerekmez. Oturum açmak, tüm MCP araçlarının şemasını prompt'a yükler - bu kurulumda işçi başına ~87.000 input token. Plan için bu maliyet anlamsız. Stateless üretim aynı işi 7.5 saniyede ve birkaç yüz token'la yapıyor.

#### Dosya sahipliği çakışınca dur

Yarım kalmış paralel yazma, hiç yazmamaktan daha kötü. Çakışma varsa parti `blocked` olur ve hiçbir işçi çalışmaz. Kullanıcıya üç net seçenek sunulur: planı düzelt, denetimi kapat, worktree izolasyonu aç.

#### Kalıcı hatalar tekrar denenmez

401/403/402/404, kota ve "model planda yok" hataları tekrar denemek sadece kota yakar. `isRetryable` bu ayrımı metinden yapar; yeni sağlayıcı hataları eklerken bu liste korunmalı.

#### Yapılandırma asla patlamaz

Bozuk JSON varsayılanlara düşer ve `aegisSwarm_status` uyarıyı gösterir. Bir yapılandırma hatası yüzünden eklentinin yüklenmemesi kabul edilemez.

#### Sürüm numarası

Proje `0.1` olarak yayınlanır: ilk çalışan sürüm. Semver ayrıntısı (`0.1.0`) değil, düz `0.1`. `package.json`, MCP `SERVER_INFO.version`, `skill.json` ve README aynı değeri taşır.

### Doğrulama

#### Birim testleri

82 test, sahte driver ile. Planlama, ayrıştırma, dosya sahipliği, eşzamanlılık, yeniden deneme, iptal, kalıcılık, geriye dönük şema uyumluluğu, yapılandırma ve rapor. Canlı servise dokunmaz, token harcamaz.

| Dosya | Test |
|---|---|
| `test/engine.test.js` | 22 |
| `test/plan.test.js` | 17 |
| `test/config.test.js` | 15 |
| `test/report.test.js` | 12 |
| `test/limiter.test.js` | 11 |
| `test/storage.test.js` | 6 |

```
ℹ tests 82
ℹ pass 82
ℹ fail 0
```

#### Duman testi

`npm run smoke` sunucuyu açar, altı aracı listeler, servise bağlanır ve bilinmeyen bir parti kimliğini sorgular. 287 ms sürer, token harcamaz.

#### Canlı testler

Her betik sonunda yazdığı dosyaları okuyup içeriğini doğrular; yeşil rapor sessiz hatayı gizleyemez.

| Test | Sonuç |
|---|---|
| MCP `doctor` | 632 model, 273 ajan, dört rol de geçerli |
| `live-test.mjs` (2 dosya, plan verilmiş) | 2/2, 24 saniye, `alpha.txt` = ALPHA, `beta.txt` = BETA |
| `live-test2.mjs planner` | 2/2, 30 saniye, `plan: planner`, iki dosya da yerinde |
| `live-test2.mjs concurrency` | 4/4, 42 saniye, kuyruk çalıştı, dört dosya da yerinde |
| `live-test2.mjs conflict` | `blocked`, 0 saniye, hiçbir dosya yazılmadı |
| Plugin `run` (3 işçi paralel) | 3/3, 18 saniye, üç dosya doğru |
| `POST /api/worktree/remove` | 404 - yanlış rota |
| `DELETE /api/worktree` | 400 "directory unavailable" - doğru rota, doğru hata |

#### Kurulum testi

İzole bir `OPENCODE_CONFIG_DIR` üzerinde sıfırdan kurulum: eklenti eklendi, kullanıcının başka eklentisi korundu, yedek yazıldı, ikinci çalıştırma hiçbir şey değiştirmedi. Symlink izni olmayan makineler için kopyalama yolu 13/13 doğru: dört kaynak dizin ve `package.json`/`LICENSE` kopyalanır, `scripts`/`docs`/`test`/`assets`/`skills` ve `.md` dosyaları kopyalanmaz.

### Bilinerek bırakılan sınırlar

- Worktree izolasyonu varsayılan kapalı; birleştirme otomatik değil. Worktree yalnızca git deposunda açılabilir.
- Planner bir LLM; kötü plan manuel `plan` ile ezilir.
- Kuyruk derinliği sınırsız (`maxTasks` pratikte sınırlar).
- Dağıtık çalışma yok; tüm işçiler aynı serviste.
- TUI'de canlı panel yok; durum araçla sorgulanır.

Bunlar eksiklik değil, kapsam kararı. Her biri README'de ve `skills/aegis-swarm/references/troubleshooting.md` içinde yazılı.

---

## <img src="../assets/flag-en.svg" alt="English" width="24" height="16" /> English

### Starting point

An OpenCode V2.2.7 installation: 12 plugins, 36 MCP servers, 266 agent files, 271 commands, 107 skills. The user wanted a swarm that works in the TUI, GUI and CLI, with a model assignable per role - like Antigravity's multi-agent manager.

The constraints were clear: delete nothing that works, repair only what is broken, disable nothing.

### Problems found and fixed

#### None of the 266 agents could start

Every agent file carried `model: anthropic/claude-*` but no `anthropic` provider was configured. Every agent pointed silently at a dead reference.

202 broken model lines were removed; agents now inherit the session model. 77 files had a V1 `permission:` map converted to a V2 `permissions:` list (`bash`→`shell`, `task`→`subagent`, `write`→`edit`; `list`/`lsp`/`patch` dropped).

#### `name:` produced 546-1386 warnings

V2 does not recognise the field. Removed from all 266 files. Warnings dropped to zero.

#### Three plugins loaded but registered nothing

`micode`, `morph`, `opencode-conductor`. Two separate root causes:

1. V2 auto-loads only `index.js`; loose `.mjs` files under `plugins/` were never loaded.
2. Missing dependencies: `jsonc-parser`, `@morphllm/morphsdk`, `bun-pty`.

Each became a directory (`index.mjs` + `package.json` exports), the dependencies were installed, and `plugins/v1-bridge.mjs` was written - an adapter that calls the V1 hook factory and re-registers `hooks.tool` entries through `ctx.tool.transform`.

Result: micode 33 tools, morph 3 tools, conductor 5 tools.

#### Secrets lived in `opencode.json`

brave/tavily/shodan/jina keys moved to `~/.config/opencode/.secrets/<name>` and referenced with `{file:...}`. `{env:}` did not work because the OpenCode service does not see Windows user environment variables set after it starts.

#### `subagent_depth` was in the wrong place

V2 rejects it at the top level; moved under `experimental.subagent_depth`.

### Why the swarm was written from scratch

Three existing solutions were evaluated and rejected:

| Project | Why rejected |
|---|---|
| `opencode-swarm` (ZaxbyHub) | Depends on the V1 SDK (`@opencode-ai/plugin ^1.18.3`); its installer disables the built-in `explore`/`general` agents, violating the constraint. |
| `swarm-tools` | Requires Bun + Ollama + a separate CLI; an external runtime dependency. |
| `opencode-workflows` | Installs 20+ agents, risking overwrite of the existing 266. |

Our own build uses only `@opencode/plugin@2.4.5` and disables nothing.

### Bugs found in the first version

Real failures that surfaced during testing:

1. **The message shape was assumed wrong.** V2 returns `{ type: 'assistant', content: [...] }`, not `{ role, parts }`. The first test returned empty text.
2. **Configuration was frozen at setup.** Switched to re-reading per call; the limiter rebuilds when caps change.
3. **Tool names came out unnamespaced.** An explicit `aegisSwarm_` prefix was added.
4. **`title` showed `undefined` when omitted.** Added a `task N` fallback.
5. **`roles` was ignored.** `plan(task, onlyRoles)` now filters.
6. **`session.wait` returned 404.** The correct route is `/api/experimental/session/{id}/wait`.
7. **The reply filter was wrong.** The id `prompt` returns belongs to the user message; the assistant message must be searched after that id.
8. **`directory` never reached the engine.** Workers wrote to the wrong directory.
9. **The planner opened a full agent session.** It fiddled with tools, stalled, and paid tens of thousands of tokens of prefix it did not need. Moved to the stateless generation endpoint (`/api/experimental/generate/text`): 7.5 seconds, clean JSON, zero tool load.
10. **Old batch records were unreadable.** v1 wrote `{ batchID, results }`, v2 writes `{ id, tasks }`. `normalizeBatch` reads both.
11. **The conflict report did not say why.** It now lists the clashing path and which subtasks claimed it.

### Bugs found in the second pass

API shapes were re-audited during the version and documentation pass:

12. **Plugin `worktree.create` used the wrong shape.** It sent `{ sourceDirectory, directory, branch }`; the real `Worktree.CreateInput` is `{ projectID, from, branch, directory, name }` with only `projectID` required. Fixed.
13. **Plugin `worktree.remove` omitted `projectID`.** `Worktree.RemoveInput` requires all three fields (`projectID`, `directory`, `force`). Fixed.
14. **The MCP worktree delete route was wrong.** `POST /api/worktree/remove` returns 404; the real route is `DELETE /api/worktree`. Verified live: 404 → 400 "directory unavailable" (correct error, correct route).
15. **The plugin picked the wrong default model.** `model.list()[0]` returns the alphabetical first entry (`tinsel-alpha-free`), not the user's selection. `model.default()` returns the right answer. This affected every role left at `model: null`.

### Bugs found in the third pass

After the version and language pass, the question "is it definitely free of bugs?" led to testing cancellation, timeouts, worktrees and persistence one by one:

16. **Draining the queue sank the batch.** When `cancel()` drained the queue it rejected the queued jobs' promises. The engine did not catch that rejection; `Promise.all` threw, `run()` rejected, and the record of every worker that had already run was never written. Reproduced with 5 workers at cap 3: `run()` threw "cancelled". A limiter rejection now becomes a `cancelled` task result.
17. **Cancelled work was counted as `failed`.** The error from an interrupted session skipped the abort check and was even treated as retryable, so it retried up to `maxRetries`. Cancellation is now its own state: `cancelled`, not retried.
18. **Cancel did not interrupt a retry backoff.** `delay(ms, signal)` attached its listener after the abort could already have fired, so an already-aborted signal was missed and the wait ran to completion. Measured 2174 ms; 160 ms after the fix.
19. **`delay` and `withDeadline` unref'd their timers.** When that timer was the only pending handle, Node exited without waiting. A 300 ms `delay` did not take 300 ms; the process died with "unsettled top-level await". Timeout and retry were effectively dead paths.
20. **A worktree was recreated on every attempt.** `createWorktree` sat inside the attempt loop, so a retry both discarded the edits the previous attempt had made and left another directory on disk. Now one worktree per task, shared by both attempts.
21. **Pruning went blind past one page.** `scan({ limit: 500 })` was called once. With more than 500 batches stored, `keepBatches` never applied. Measured: 700 records with `keepBatches: 5` left 206 behind. The cursor is now followed through every page; the same scenario leaves 5.

### Bugs found in the fourth pass

All five source files were read end to end, and every new fix got a regression test:

22. **The MCP file store went blind at the first page.** `makeFileStorage.scan` returned `limit` records and stopped, with no `next` cursor at all. Since the engine follows the cursor, after 200 batches neither listing nor pruning could see the newest records. This was the twin of bug 21 on the plugin side: the same fix was needed in both transports. There is a `next` cursor now; 25 records at limit 10 gives three pages with no duplicates.
23. **Writing the batch file was not atomic.** `writeFileSync` wrote straight to the target, so a crash mid-write turned the whole history into half a JSON document. It now writes a temporary file and renames it into place.
24. **`cancel()` cancelled the whole engine.** The `cancelled` flag was engine-wide and reset at the start of every `run()`. A new batch starting while a cancelled batch was still unwinding inherited the flag and returned `cancelled` without doing any work. `cancel()` also only reached the controllers in the `running` map, so a worker still in the queue was never aborted. Cancellation is per worker now: each task registers its own `AbortController` in a set and `cancel()` aborts them all.
25. **A worktree that failed to open reported the worker as "cancelled".** `createWorktree` ran inside the limiter but outside the `try`, so the error it threw reached the generic `.catch` and was labelled `cancelled`. Turning `isolateWorktrees: true` on in a non-git directory said "cancelled" even though the work never started. It is `failed` now, with the real cause in the error text.
26. **`doctor` printed the model name twice.** With `role.model` set, `ref` resolved to the same value, so the line read `commandcode/deepseek/deepseek-v4.1-flash (commandcode/deepseek/deepseek-v4.1-flash)`. A configured model now shows only the model; a role without one shows the resolved session default.

Alongside those: the plugin's `aegisSwarm_run` never exposed a `directory` argument (MCP did), now it does. An unused `diffFiles` import and re-export were removed from `engine.js`. `server.js` only attaches its stdio loop when it is the entry point, so the storage layer is testable.

### Design decisions and their reasons

#### The core is transport-agnostic

`createEngine({ driver, storage, log })`. The plugin talks through `ctx`, the MCP server over HTTP. One engine, one behaviour. A bug fixed in one transport is fixed in both.

#### The planner never opens a session

Producing a plan needs no tools, history or session state. Opening a session loads every MCP tool schema into the prompt - around 87,000 input tokens per worker in this installation. That cost is absurd for a plan. Stateless generation does the same job in 7.5 seconds and a few hundred tokens.

#### Stop on file ownership conflicts

A half-finished parallel write is worse than no write. On a conflict the batch becomes `blocked` and no worker runs. The user gets three clear options: fix the plan, turn the check off, enable worktree isolation.

#### Permanent errors are not retried

401/403/402/404, quota and "model not in plan" failures only burn quota when retried. `isRetryable` draws that line from the error text; keep the list intact when adding provider errors.

#### Configuration never throws

Malformed JSON falls back to defaults and `aegisSwarm_status` reports the warning. A configuration mistake must never keep the plugin from loading.

#### Version number

The project ships as `0.1`: the first working release. Not the semver detail (`0.1.0`), plain `0.1`. `package.json`, MCP `SERVER_INFO.version`, `skill.json` and the README all carry the same value.

### Verification

#### Unit tests

82 tests against a fake driver. Planning, parsing, file ownership, concurrency, retries, cancellation, persistence, backward-compatible schema reads, configuration and reporting. No live service, no tokens.

| File | Tests |
|---|---|
| `test/engine.test.js` | 22 |
| `test/plan.test.js` | 17 |
| `test/config.test.js` | 15 |
| `test/report.test.js` | 12 |
| `test/limiter.test.js` | 11 |
| `test/storage.test.js` | 6 |

```
ℹ tests 82
ℹ pass 82
ℹ fail 0
```

#### Smoke test

`npm run smoke` starts the server, lists six tools, reaches the service and queries an unknown batch id. Takes 287 ms and spends no tokens.

#### Live tests

Every script reads the files it wrote back and checks their content, so a green report cannot hide a silent failure.

| Test | Result |
|---|---|
| MCP `doctor` | 632 models, 273 agents, all four roles valid |
| `live-test.mjs` (2 files, caller plan) | 2/2, 24 seconds, `alpha.txt` = ALPHA, `beta.txt` = BETA |
| `live-test2.mjs planner` | 2/2, 30 seconds, `plan: planner`, both files present |
| `live-test2.mjs concurrency` | 4/4, 42 seconds, the queue worked, all four files present |
| `live-test2.mjs conflict` | `blocked`, 0 seconds, nothing written |
| Plugin `run` (3 workers in parallel) | 3/3, 18 seconds, three correct files |
| `POST /api/worktree/remove` | 404 - wrong route |
| `DELETE /api/worktree` | 400 "directory unavailable" - correct route, correct error |

#### Install test

A from-scratch install against an isolated `OPENCODE_CONFIG_DIR`: the plugin was added, the user's other plugin was preserved, a backup was written, and a second run changed nothing. The copy fallback for machines without symlink privilege verified 13/13: the four source directories plus `package.json`/`LICENSE` are copied; `scripts`/`docs`/`test`/`assets`/`skills` and the `.md` files are not.

### Deliberate limits

- Worktree isolation is off by default and merging is not automatic. A worktree can only be created in a git checkout.
- The planner is an LLM; a bad plan is overridden with `plan`.
- Queue depth is unbounded (`maxTasks` bounds it in practice).
- No distributed execution; every worker lives in the same service.
- No live TUI panel; poll state with a tool.

These are scope decisions, not gaps. Each is stated in the README and in `skills/aegis-swarm/references/troubleshooting.md`.
