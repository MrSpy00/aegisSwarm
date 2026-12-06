# Mimari / Architecture

Bu belge aegisSwarm'ın iç yapısını anlatır. Davranışı değiştirmeden önce burayı okuyun.
This document describes aegisSwarm's internals. Read it before changing behaviour.

---

## <img src="../assets/flag-tr.svg" alt="Türkçe" width="24" height="16" /> Türkçe

### Katmanlar

```
src/
├── core/            taşımadan bağımsız çekirdek
│   ├── config.js    yükleme, birleştirme, doğrulama, varsayılanlar
│   ├── limiter.js   eşzamanlılık, zaman aşımı, yeniden deneme sınıflandırması
│   ├── plan.js      planner prompt'u, JSON ayrıştırma, dosya sahipliği
│   ├── report.js    mesaj çıkarma, diff okuma, markdown rapor
│   └── engine.js    orkestrasyon: planla → doğrula → koş → raporla
├── plugin/          OpenCode V2 eklentisi (in-process)
│   └── index.js     ctx.session / ctx.worktree / ctx.storage adaptörü
└── mcp/             bağımsız MCP sunucusu (HTTP üzerinden)
    └── server.js    JSON-RPC stdio + servis istemcisi
```

Çekirdek hiçbir transport bilmez. `createEngine({ driver, storage, log })` alır ve iki taşıma aynı motoru kullanır. Bu, plugin ile MCP'nin davranışının ayrışmamasını garanti eder — birinde düzeltilen bir hata diğerinde de düzelir.

### Driver sözleşmesi

Motorun transport'tan beklediği tek şey bu nesnedir. On metot, hepsi zorunlu:

```js
{
  defaultModel(): Promise<Model.Ref | undefined>
  listModels(): Promise<Array<{ providerID, id, name }>>
  listAgents(): Promise<Array<{ id, name }>>
  createSession({ title, agent, model, directory }): Promise<sessionID>
  runPrompt({ sessionID, text }): Promise<{ text, finish, error? }>
  generateText({ model, prompt, directory }): Promise<{ text }>
  interruptSession(sessionID): Promise<void>
  sessionFiles(sessionID): Promise<string[]>
  createWorktree({ label }): Promise<directory>
  removeWorktree(directory): Promise<void>
}
```

`generateText` planner içindir ve bilerek oturum açmaz. Bir plan üretmek için araç, geçmiş veya oturum durumu gerekmez; oturum açmak on binlerce token'lık araç önekini boşa harcar.

`defaultModel` konumun çözdüğü seçimi döndürmelidir: plugin'de `model.default()`, MCP'de `GET /api/model/default`. `model.list()` ilk elemanı alfabetik ilk modeldir, kullanıcının seçimi değil.

### Akış

```
run({ task, plan?, roles?, directory? })
  │
  ├─ config = loadConfig()                    her çağrıda yeniden okunur
  ├─ allowed = roles ∩ config.roles
  │
  ├─ plan verildiyse → normalize + dosya çakışması
  └─ verilmediyse    → planBatch()
        ├─ tek rol       → planner atlanır, tek görev
        ├─ generateText  → plannerPrompt
        ├─ parsePlan     → JSON ayrıştır, doğrula, sınırla
        └─ başarısızsa   → tek görevlik yedek
  │
  ├─ çakışma varsa → status "blocked", hiçbir işçi koşmaz
  │
  └─ Promise.all(tasks.map(runTask))
        └─ limiterFor(config)(model, ...)
              └─ deneme döngüsü
                    ├─ createWorktree (opsiyonel)
                    ├─ createSession
                    ├─ runPrompt + withDeadline
                    ├─ sessionFiles → diff
                    └─ hata → isRetryable? → bekle → tekrar
  │
  └─ persist + renderBatch
```

### Eşzamanlılık garantisi

`makeLimiter` iki değişmez tutar:

1. Aynı anda koşan iş sayısı global sınırı aşmaz.
2. Bir sağlayıcının koşan iş sayısı kendi sınırını aşmaz.

Kritik ayrıntı: kuyruk taranırken sağlayıcı sınırına takılan bir iş atlanır, kuyruğun geri kalanı denenir. Bu olmadan, sınırı dolu bir sağlayıcının işi kuyruğun başında durup diğer sağlayıcıların işlerini kilitlerdi. `test/limiter.test.js` bunu ayrıca doğrular.

Yapılandırma değişince limiter yeniden kurulur ve eski kuyruk boşaltılır. Bu, çalışma sırasında `aegisSwarm.json` düzenlemesinin etkili olmasını sağlar.

### Yeniden deneme sınıflandırması

`isRetryable` hatayı metninden sınıflar:

| Desen | Sonuç |
|---|---|
| timeout, ETIMEDOUT, ECONNRESET, socket hang up, fetch failed | yeniden dene |
| 429, 500, 502, 503, 504, rate limit, overloaded | yeniden dene |
| 401, 403, 402, 404, invalid api key, not in plan, quota | tekrar deneme |

Kalıcı hataları tekrar denemek sadece kota yakar. Listeye yeni bir sağlayıcı hatası eklerken bu ayrımı koruyun.

### Plan ayrıştırma

`extractJsonArray` modelin cevabındaki ilk JSON dizisini bulur:

- Kod bloklarını soyar.
- Diziyi kapatırken string içindeki parantezleri yok sayar (derinlik sayacı string durumunu izler).
- Ayrıştırılamazsa `null` döner.

`parsePlan` sonra her öğeyi doğrular: prompt boş olamaz, rol izinli listeden olmalı, dosya yolları normalize edilir ve tekilleştirilir, görev sayısı `maxTasks` ile sınırlanır.

Plan kullanılamazsa **tek görevlik yedeğe** düşer. Sessizce yanlış bir plan uygulamaz.

### Dosya sahipliği

`findFileConflicts` iki tür çakışma bulur:

1. **Tam çakışma:** iki görev aynı yolu talep eder.
2. **İç içe çakışma:** biri `src/` diğeri `src/app.js` talep eder.

Karşılaştırma ayırıcıdan bağımsızdır (`\` ve `/` eşdeğer) ve `./` öneki temizlenir. Kardeş önekler çakışma sayılmaz: `src/lib` ile `src/library.js` ayrı yollardır.

### Kalıcılık

Parti kayıtları `batch:<id>` anahtarı altında saklanır. Plugin `ctx.storage` kullanır; MCP sunucusu servis durum klasöründe tek bir JSON dosyası tutar (bağımlılık eklememek için).

`normalizeBatch` iki şemayı da okur: v1'in `{ batchID, results }` ve v2'nin `{ id, tasks }`. Sürüm yükseltmesi geçmişi silmez.

`keepBatches` sınırı aşılınca en eski kayıtlar silinir.

### Neden iki taşıma

Plugin yolu en hızlısı: servise HTTP turu yok, `ctx` doğrudan kullanılıyor. MCP yolu ise OpenCode dışındaki istemciler için tek seçenek.

MCP sunucusu servisi `service.json` dosyasından bulur ve basic auth ile konuşur. Bu dosya yoksa anlaşılır bir hata verir; sessizce boş dönmez.

### Genişletme noktaları

- **Yeni rol:** `aegisSwarm.json` içindeki `roles` altına ekleyin. Motor rol listesini yapılandırmadan okur; kod değişmez.
- **Yeni taşıma:** `driver` sözleşmesini uygulayın ve `createEngine`'e verin. Çekirdeğe dokunmayın.
- **Yeni araç:** `plugin/index.js` veya `mcp/server.js` içinde tanımlayın; mantığı motora ekleyin ki iki taşıma aynı davransın.

---

## <img src="../assets/flag-en.svg" alt="English" width="24" height="16" /> English

### Layers

```
src/
├── core/            transport-agnostic core
│   ├── config.js    load, merge, validate, defaults
│   ├── limiter.js   concurrency, deadlines, retry classification
│   ├── plan.js      planner prompt, JSON parsing, file ownership
│   ├── report.js    message extraction, diff reading, markdown report
│   └── engine.js    orchestration: plan → validate → run → report
├── plugin/          OpenCode V2 plugin (in-process)
│   └── index.js     ctx.session / ctx.worktree / ctx.storage adapter
└── mcp/             standalone MCP server (over HTTP)
    └── server.js    JSON-RPC stdio + service client
```

The core knows no transport. It takes `createEngine({ driver, storage, log })` and both transports drive the same engine. That guarantees the plugin and the MCP server never drift: a bug fixed in one is fixed in both.

### Driver contract

The only thing the engine expects from a transport is this object. Ten methods, all required:

```js
{
  defaultModel(): Promise<Model.Ref | undefined>
  listModels(): Promise<Array<{ providerID, id, name }>>
  listAgents(): Promise<Array<{ id, name }>>
  createSession({ title, agent, model, directory }): Promise<sessionID>
  runPrompt({ sessionID, text }): Promise<{ text, finish, error? }>
  generateText({ model, prompt, directory }): Promise<{ text }>
  interruptSession(sessionID): Promise<void>
  sessionFiles(sessionID): Promise<string[]>
  createWorktree({ label }): Promise<directory>
  removeWorktree(directory): Promise<void>
}
```

`generateText` exists for the planner and deliberately opens no session. Producing a plan needs no tools, history or session state; opening a session wastes tens of thousands of tokens on the tool prefix.

`defaultModel` must return the selection the location resolves to: `model.default()` in the plugin, `GET /api/model/default` over MCP. The first element of `model.list()` is the alphabetical first model, not the user's choice.

### Flow

```
run({ task, plan?, roles?, directory? })
  │
  ├─ config = loadConfig()                    re-read on every call
  ├─ allowed = roles ∩ config.roles
  │
  ├─ plan given → normalize + file conflicts
  └─ not given  → planBatch()
        ├─ single role     → planner skipped, one task
        ├─ generateText    → plannerPrompt
        ├─ parsePlan       → parse, validate, clamp
        └─ on failure      → single-task fallback
  │
  ├─ conflicts → status "blocked", no worker runs
  │
  └─ Promise.all(tasks.map(runTask))
        └─ limiterFor(config)(model, ...)
              └─ attempt loop
                    ├─ createWorktree (optional)
                    ├─ createSession
                    ├─ runPrompt + withDeadline
                    ├─ sessionFiles → diff
                    └─ error → isRetryable? → wait → retry
  │
  └─ persist + renderBatch
```

### Concurrency guarantee

`makeLimiter` holds two invariants:

1. The number of simultaneously running jobs never exceeds the global cap.
2. A provider's running count never exceeds its own cap.

The critical detail: while scanning the queue, a job blocked by a provider cap is skipped and the rest of the queue is tried. Without that, a job for a saturated provider at the head of the queue would lock out every other provider's work. `test/limiter.test.js` asserts this separately.

When configuration changes the limiter is rebuilt and the old queue drained, so editing `aegisSwarm.json` mid-run takes effect.

### Retry classification

`isRetryable` classifies from the error text:

| Pattern | Verdict |
|---|---|
| timeout, ETIMEDOUT, ECONNRESET, socket hang up, fetch failed | retry |
| 429, 500, 502, 503, 504, rate limit, overloaded | retry |
| 401, 403, 402, 404, invalid api key, not in plan, quota | do not retry |

Retrying permanent failures only burns quota. Keep that distinction when adding a new provider error.

### Plan parsing

`extractJsonArray` finds the first JSON array in the model reply:

- Strips code fences.
- Ignores brackets inside strings while closing the array (a depth counter tracks string state).
- Returns `null` when it cannot parse.

`parsePlan` then validates every item: the prompt cannot be empty, the role must be in the allowed list, file paths are normalised and deduplicated, and the task count is clamped to `maxTasks`.

When the plan is unusable the engine falls back to **a single task**. It never applies a wrong plan quietly.

### File ownership

`findFileConflicts` finds two kinds of conflict:

1. **Exact:** two tasks claim the same path.
2. **Nested:** one claims `src/` while another claims `src/app.js`.

Comparison is separator-independent (`\` and `/` are equivalent) and a leading `./` is stripped. Sibling prefixes are not conflicts: `src/lib` and `src/library.js` are distinct paths.

### Persistence

Batch records live under the `batch:<id>` key. The plugin uses `ctx.storage`; the MCP server keeps a single JSON file in the service state folder to avoid a dependency.

`normalizeBatch` reads both schemas: v1's `{ batchID, results }` and v2's `{ id, tasks }`. Upgrading does not lose history.

Records beyond `keepBatches` are pruned oldest first.

### Why two transports

The plugin path is the fastest: no HTTP round trip, `ctx` used directly. The MCP path is the only option for clients outside OpenCode.

The MCP server finds the service through `service.json` and speaks basic auth. A missing file produces a clear error; it never returns silently empty.

### Extension points

- **New role:** add it under `roles` in `aegisSwarm.json`. The engine reads the role list from configuration; no code changes.
- **New transport:** implement the `driver` contract and hand it to `createEngine`. Do not touch the core.
- **New tool:** define it in `plugin/index.js` or `mcp/server.js`, but put the logic in the engine so both transports behave the same.
