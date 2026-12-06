# aegisSwarm

Paralel çok ajanlı orkestrasyon. Bir görevi bağımsız alt görevlere böler, her birini kendi oturumunda ve kendi modeliyle eşzamanlı çalıştırır, sonuçları tek raporda toplar.

OpenCode eklentisi olarak TUI, GUI ve CLI içinde çalışır. Aynı çekirdek ayrıca bağımsız bir MCP sunucusu olarak da açılır; böylece Claude Code, Cursor, Codex veya Gemini CLI gibi istemciler de aynı swarm'ı sürebilir.

```
/aegis   api katmanına rate limit ekle, testlerini yaz
```

Planner görevi dosya sahipliğine göre böler, işçiler paralel koşar, çakışan dosya talebi varsa hiçbir şey çalışmadan durur.

## Neden bu var

Tek bir ajan büyük bir görevi sırayla yapar. Birbirinden bağımsız üç iş varsa üçü de aynı anda yapılabilir. aegisSwarm bunu OpenCode'un kendi oturum API'si üzerinden yapar: her işçi gerçek bir alt oturumdur, kendi ajanı ve kendi modeliyle çalışır. Sahte bir döngü değil, sizin oturumunuzun yanında açılan gerçek oturumlar.

## Kurulum

Depoyu klonlayın ve kurulum betiğini çalıştırın:

```powershell
git clone https://github.com/MrSpy00/aegisSwarm.git X:\path\to\aegisSwarm
cd X:\path\to\aegisSwarm
node scripts/install.mjs
```

Betik eklentiyi `~/.config/opencode/plugins/aegisSwarm` altına bağlar, `opencode.json` içindeki `plugins` dizisine ekler ve `aegisSwarm.json` yoksa örnek yapılandırmadan oluşturur. İkinci çalıştırma hiçbir şeyi değiştirmez. Her yazma öncesi zaman damgalı yedek alır. `npm run setup` aynı işi yapar.

MCP sunucusunu da kaydetmek isterseniz:

```powershell
node scripts/install.mjs --mcp
```

Elle MCP kaydı:

```powershell
opencode mcp add aegisSwarm --global -- node "X:\path\to\aegisSwarm\src\mcp\server.js"
```

Kurulumdan sonra OpenCode yapılandırmayı kendisi yeniler; yeniden başlatma gerekmez. Emin olmak için `/reload` yeterli.

## Kullanım

### Slash komut

```
/aegis <görev>
```

Görev planner'a gider, plan işçilere dağıtılır, rapor sohbete düşer.

### Araçlar

| Araç | Ne yapar |
|---|---|
| `aegisSwarm_run` | Görevi planlar ve paralel çalıştırır. `plan` verirseniz planner atlanır. |
| `aegisSwarm_status` | Yapılandırma, anlık eşzamanlılık, koşan işçiler, son partiler. |
| `aegisSwarm_cancel` | Koşan işçileri keser, kuyruğu boşaltır. |
| `aegisSwarm_doctor` | Model, ajan ve yapılandırma sağlığını denetler. |

`aegisSwarm_run` parametreleri:

```jsonc
{
  "task": "yapılacak iş",              // zorunlu
  "plan": [                             // opsiyonel: planner'ı atla
    { "role": "coder", "title": "api", "prompt": "...", "files": ["src/api.ts"] }
  ],
  "roles": ["coder", "reviewer"]        // opsiyonel: rol filtresi
}
```

Plan verildiğinde planner çağrılmaz; alt görevler doğrudan koşar. Bu, tekrar eden işlerde token tasarrufu sağlar ve planı sizin kontrol etmenizi sağlar.

### MCP

MCP sunucusu altı araç sunar: `aegisSwarm_run`, `aegisSwarm_status`, `aegisSwarm_batches`, `aegisSwarm_batch`, `aegisSwarm_cancel`, `aegisSwarm_doctor`.

```powershell
node src/mcp/server.js          # stdio üzerinden JSON-RPC
node scripts/smoke.mjs          # bağlantı ve araç listesi kontrolü
```

Sunucu, yerel OpenCode servisini `~/.local/state/opencode/service.json` dosyasından bulur ve HTTP basic auth ile konuşur. Farklı bir dosya için `AEGIS_SWARM_SERVICE` ortam değişkenini kullanın.

## Nasıl çalışır

```
                ┌──────────────┐
   görev  ─────▶│  planner     │  araçsız, durumsuz üretim
                └──────┬───────┘
                       │  JSON plan (rol, dosya, prompt)
                ┌──────▼───────┐
                │  doğrulama   │  dosya sahipliği çakışması?
                └──────┬───────┘
                       │  temizse
        ┌──────────────┼──────────────┐
        ▼              ▼              ▼
   ┌─────────┐   ┌─────────┐   ┌─────────┐
   │ worker  │   │ worker  │   │ worker  │   her biri kendi oturumu,
   │ coder   │   │ reviewer│   │ tester  │   kendi ajanı, kendi modeli
   └────┬────┘   └────┬────┘   └────┬────┘
        └──────────────┼──────────────┘
                       ▼
                  tek rapor
```

1. **Planlama.** Planner rolü stateless üretim uç noktasını kullanır: oturum açmaz, araç yüklemez. Bir plan için on binlerce token'lık araç öneki ödemek anlamsız.
2. **Doğrulama.** Plan JSON'u ayrıştırılır, roller denetlenir, dosya sahipliği çakışması aranır. Çakışma varsa parti `blocked` olur ve hiçbir işçi çalışmaz.
3. **Çalıştırma.** Her alt görev kendi oturumunda koşar. Eşzamanlılık global ve sağlayıcı bazında sınırlanır. Her işçinin kendi zaman aşımı ve geri çekilmeli yeniden denemesi vardır.
4. **Raporlama.** Sonuçlar tek markdown raporunda birleşir. İşçi çıktısı veri olarak aktarılır, yeniden yorumlanmaz.

Hiçbir şey siz çağırmadan çalışmaz. Eklenti yüklenirken yalnızca araçları kaydeder.

## Yapılandırma

`~/.config/opencode/aegisSwarm.json`. Dosya her çağrıda yeniden okunur; düzenleme sonrası yeniden başlatma gerekmez.

```jsonc
{
  "enabled": true,
  "maxConcurrency": 3,          // aynı anda koşan işçi üst sınırı
  "timeoutMs": 900000,          // işçi başına duvar saati sınırı
  "maxRetries": 1,              // ilk hatadan sonra ek deneme
  "retryDelayMs": 2000,         // geri çekilme tabanı (her denemede iki katı)
  "isolateWorktrees": false,    // her işçiye kendi git worktree'si
  "maxTasks": 8,                // tek partide en fazla alt görev
  "keepBatches": 25,            // saklanan parti sayısı
  "enforceFileOwnership": true, // çakışan dosya talebinde dur
  "providerConcurrency": {
    "commandcode": 3            // sağlayıcı bazında ek sınır
  },
  "roles": {
    "architect": { "agent": "plan",    "model": null },
    "coder":     { "agent": "build",   "model": null },
    "reviewer":  { "agent": "general", "model": null },
    "tester":    { "agent": "general", "model": null }
  },
  "defaultPlan": ["coder"]
}
```

`model: null` oturumun varsayılan modelini kullanır. Rol bazında `timeoutMs`, `maxRetries`, `retryDelayMs` ve `isolateWorktree` de verebilirsiniz; rol değeri üst düzey değeri ezer.

Yapılandırma dosyası bozuksa varsayılanlara düşer ve `aegisSwarm_status` uyarıyı gösterir. Asla yükleme sırasında patlamaz.

## Eşzamanlılık ve hata davranışı

- **Global sınır** her zaman uygulanır. Sağlayıcı sınırı olan bir iş, kuyruğun başını tıkamaz; arkasındaki işler koşmaya devam eder.
- **Yeniden deneme** yalnızca geçici hatalarda olur: zaman aşımı, ağ hatası, 429, 5xx. Kimlik doğrulama, kota ve "model planda yok" hataları kalıcı sayılır ve tekrar denenmez.
- **Zaman aşımı** işçi başına ayrıdır ve iptal sinyaliyle birlikte çalışır.
- **İptal** koşan oturumları keser ve kuyruğu boşaltır.
- **Tek işçi hatası** partiyi çökertmez; o görev `failed` işaretlenir, diğerleri devam eder.

## Dosya sahipliği

Paralel yazmanın tek gerçek riski iki işçinin aynı dosyaya dokunmasıdır. Planner her alt görevden `files` dizisi ister. İki alt görev aynı dosyayı ya da iç içe yolları (`src/` ve `src/app.js`) talep ederse parti `blocked` olur ve hiçbir şey yazılmaz.

Kapatmak için `enforceFileOwnership: false`. Çakışmayı görmezden gelmek yerine `isolateWorktrees: true` ile her işçiye kendi worktree'sini vermek genelde daha doğru.

## Testler

```powershell
npm test          # 41 birim testi, canlı servise dokunmaz
npm run smoke     # MCP bağlantısı ve araç listesi
node scripts/live-test.mjs <dizin>    # gerçek swarm, iki dosya
node scripts/live-test2.mjs planner <dizin>
```

Birim testleri sahte bir driver kullanır: planlama, eşzamanlılık, yeniden deneme, iptal ve kalıcılık deterministik olarak doğrulanır, token harcanmaz.

## Sınırlar

Bilinen ve kabul edilmiş sınırlar:

- **Worktree izolasyonu varsayılan kapalı.** Açıkken işçiler kendi worktree'lerinde çalışır ama değişiklikleri otomatik birleştirilmez; birleştirme sizin işiniz.
- **Planner bir LLM.** Kötü bir plan manuel `plan` parametresiyle ezilebilir. Plan ayrıştırılamazsa tek görevlik yedeğe düşer, sessizce yanlış plan uygulamaz.
- **Kuyruk derinliği sınırsız.** Çok büyük bir parti bellekte birikir; `maxTasks` bunu pratikte sınırlar.
- **Sadece tek makine.** Dağıtık çalışma yok; tüm işçiler aynı OpenCode servisinde koşar.
- **TUI'de canlı panel yok.** Durum `aegisSwarm_status` ile sorgulanır.

## Lisans

MIT. Ayrıntılar `LICENSE` dosyasında.
