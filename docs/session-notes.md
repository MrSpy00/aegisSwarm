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

41 test, sahte driver ile. Planlama, ayrıştırma, dosya sahipliği, eşzamanlılık, yeniden deneme, iptal, kalıcılık, geriye dönük şema uyumluluğu. Canlı servise dokunmaz, token harcamaz.

```
ℹ tests 41
ℹ pass 41
ℹ fail 0
```

#### Canlı testler

| Test | Sonuç |
|---|---|
| MCP `doctor` | 632 model, 273 ajan, dört rol de geçerli |
| MCP `run` (2 dosya, plan verilmiş) | 2/2, 18 saniye, dosyalar doğru içerikle yazıldı |
| MCP `run` (planner yolu) | 2/2, 27 saniye, `plan: planner` |
| MCP `run` (4 işçi, sınır 3) | 4/4, 32 saniye, kuyruk çalıştı |
| MCP `run` (çakışan dosya) | `blocked`, 0 saniye, hiçbir dosya yazılmadı |
| Plugin `run` (3 işçi paralel) | 3/3, 18 saniye, üç dosya doğru |
| `POST /api/worktree/remove` | 404 - yanlış rota |
| `DELETE /api/worktree` | 400 "directory unavailable" - doğru rota, doğru hata |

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

41 tests against a fake driver. Planning, parsing, file ownership, concurrency, retries, cancellation, persistence, backward-compatible schema reads. No live service, no tokens.

```
ℹ tests 41
ℹ pass 41
ℹ fail 0
```

#### Live tests

| Test | Result |
|---|---|
| MCP `doctor` | 632 models, 273 agents, all four roles valid |
| MCP `run` (2 files, caller plan) | 2/2, 18 seconds, files written with the right content |
| MCP `run` (planner path) | 2/2, 27 seconds, `plan: planner` |
| MCP `run` (4 workers, cap 3) | 4/4, 32 seconds, the queue worked |
| MCP `run` (conflicting file) | `blocked`, 0 seconds, nothing written |
| Plugin `run` (3 workers in parallel) | 3/3, 18 seconds, three correct files |
| `POST /api/worktree/remove` | 404 - wrong route |
| `DELETE /api/worktree` | 400 "directory unavailable" - correct route, correct error |

### Deliberate limits

- Worktree isolation is off by default and merging is not automatic. A worktree can only be created in a git checkout.
- The planner is an LLM; a bad plan is overridden with `plan`.
- Queue depth is unbounded (`maxTasks` bounds it in practice).
- No distributed execution; every worker lives in the same service.
- No live TUI panel; poll state with a tool.

These are scope decisions, not gaps. Each is stated in the README and in `skills/aegis-swarm/references/troubleshooting.md`.
