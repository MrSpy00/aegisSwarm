# Mimari

Bu belge aegisSwarm'ın iç yapısını anlatır. Davranışı değiştirmeden önce burayı okuyun.

## Katmanlar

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

## Driver sözleşmesi

Motorun transport'tan beklediği tek şey bu nesnedir:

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

## Akış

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

## Eşzamanlılık garantisi

`makeLimiter` iki değişmez tutar:

1. Aynı anda koşan iş sayısı global sınırı aşmaz.
2. Bir sağlayıcının koşan iş sayısı kendi sınırını aşmaz.

Kritik ayrıntı: kuyruk taranırken sağlayıcı sınırına takılan bir iş atlanır, kuyruğun geri kalanı denenir. Bu olmadan, sınırı dolu bir sağlayıcının işi kuyruğun başında durup diğer sağlayıcıların işlerini kilitlerdi. `test/limiter.test.js` bunu ayrıca doğrular.

Yapılandırma değişince limiter yeniden kurulur ve eski kuyruk boşaltılır. Bu, çalışma sırasında `aegisSwarm.json` düzenlemesinin etkili olmasını sağlar.

## Yeniden deneme sınıflandırması

`isRetryable` hatayı metninden sınıflar:

| Desen | Sonuç |
|---|---|
| timeout, ETIMEDOUT, ECONNRESET, socket hang up, fetch failed | yeniden dene |
| 429, 500, 502, 503, 504, rate limit, overloaded | yeniden dene |
| 401, 403, 402, 404, invalid api key, not in plan, quota | tekrar deneme |

Kalıcı hataları tekrar denemek sadece kota yakar. Listeye yeni bir sağlayıcı hatası eklerken bu ayrımı koruyun.

## Plan ayrıştırma

`extractJsonArray` modelin cevabındaki ilk JSON dizisini bulur:

- Kod bloklarını soyar.
- Diziyi kapatırken string içindeki parantezleri yok sayar (derinlik sayacı string durumunu izler).
- Ayrıştırılamazsa `null` döner.

`parsePlan` sonra her öğeyi doğrular: prompt boş olamaz, rol izinli listeden olmalı, dosya yolları normalize edilir ve tekilleştirilir, görev sayısı `maxTasks` ile sınırlanır.

Plan kullanılamazsa **tek görevlik yedeğe** düşer. Sessizce yanlış bir plan uygulamaz.

## Dosya sahipliği

`findFileConflicts` iki tür çakışma bulur:

1. **Tam çakışma:** iki görev aynı yolu talep eder.
2. **İç içe çakışma:** biri `src/` diğeri `src/app.js` talep eder.

Karşılaştırma ayırıcıdan bağımsızdır (`\` ve `/` eşdeğer) ve `./` öneki temizlenir. Kardeş önekler çakışma sayılmaz: `src/lib` ile `src/library.js` ayrı yollardır.

## Kalıcılık

Parti kayıtları `batch:<id>` anahtarı altında saklanır. Plugin `ctx.storage` kullanır; MCP sunucusu servis durum klasöründe tek bir JSON dosyası tutar (bağımlılık eklememek için).

`normalizeBatch` iki şemayı da okur: v1'in `{ batchID, results }` ve v2'nin `{ id, tasks }`. Sürüm yükseltmesi geçmişi silmez.

`keepBatches` sınırı aşılınca en eski kayıtlar silinir.

## Neden iki taşıma

Plugin yolu en hızlısı: servise HTTP turu yok, `ctx` doğrudan kullanılıyor. MCP yolu ise OpenCode dışındaki istemciler için tek seçenek.

MCP sunucusu servisi `service.json` dosyasından bulur ve basic auth ile konuşur. Bu dosya yoksa anlaşılır bir hata verir; sessizce boş dönmez.

## Genişletme noktaları

- **Yeni rol:** `aegisSwarm.json` içindeki `roles` altına ekleyin. Motor rol listesini yapılandırmadan okur; kod değişmez.
- **Yeni taşıma:** `driver` sözleşmesini uygulayın ve `createEngine`'e verin. Çekirdeğe dokunmayın.
- **Yeni araç:** `plugin/index.js` veya `mcp/server.js` içinde tanımlayın; mantığı motora ekleyin ki iki taşıma aynı davransın.
