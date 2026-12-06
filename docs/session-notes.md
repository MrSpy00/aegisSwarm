# Bu oturumda ne yapıldı

Bu belge, aegisSwarm'ın doğduğu oturumun teknik kaydı. Ne bozuktu, ne düzeltildi, hangi kararlar neden alındı.

## Başlangıç noktası

OpenCode V2.2.7 üzerinde çalışan bir kurulum: 12 eklenti, 36 MCP sunucusu, 266 ajan dosyası, 271 komut, 107 beceri. Kullanıcı TUI, GUI ve CLI'de çalışan, rol başına model atanabilen bir swarm istedi — Antigravity'nin çok ajanlı yöneticisi gibi.

Kısıtlar netti: çalışan hiçbir şey silinmeyecek, yalnızca bozuk olan onarılacak, hiçbir şey devre dışı bırakılmayacak.

## Bulunan ve düzeltilen sorunlar

### 266 ajanın hiçbiri başlayamıyordu

Tüm ajan dosyalarında `model: anthropic/claude-*` yazıyordu ama kurulumda `anthropic` sağlayıcısı yoktu. Yani her ajan sessizce ölü bir referansa bağlıydı.

202 bozuk model satırı silindi; ajanlar artık oturumun modelini devralıyor. 77 dosyadaki V1 `permission:` haritası V2 `permissions:` listesine çevrildi (`bash`→`shell`, `task`→`subagent`, `write`→`edit`; `list`/`lsp`/`patch` düşürüldü).

### `name:` alanı 546-1386 uyarı üretiyordu

V2 bu alanı tanımıyor. 266 dosyadan kaldırıldı. Uyarı sayısı sıfıra indi.

### Üç eklenti yükleniyor ama hiçbir şey kaydetmiyordu

`micode`, `morph`, `opencode-conductor`. İki ayrı kök neden:

1. V2 yalnızca `index.js`'i otomatik yüklüyor; `plugins/` altında duran çıplak `.mjs` dosyaları yüklenmiyordu.
2. Eksik bağımlılıklar: `jsonc-parser`, `@morphllm/morphsdk`, `bun-pty`.

Her biri dizine çevrildi (`index.mjs` + `package.json` exports), bağımlılıklar kuruldu, `plugins/v1-bridge.mjs` yazıldı — V1 kanca fabrikasını çağırıp `hooks.tool` girdilerini `ctx.tool.transform` üzerinden yeniden kaydeden bir adaptör.

Sonuç: micode 33 araç, morph 3 araç, conductor 5 araç.

### Sırlar `opencode.json` içindeydi

brave/tavily/shodan/jina anahtarları `~/.config/opencode/.secrets/<ad>` altına taşındı ve `{file:...}` ile referanslandı. `{env:}` çalışmadı çünkü OpenCode servisi, sonradan ayarlanan Windows kullanıcı ortam değişkenlerini görmüyor.

### `subagent_depth` yanlış yerdeydi

V2 üst düzeyde kabul etmiyor; `experimental.subagent_depth` altına taşındı.

## Swarm neden sıfırdan yazıldı

Üç mevcut çözüm değerlendirildi ve reddedildi:

| Proje | Neden reddedildi |
|---|---|
| `opencode-swarm` (ZaxbyHub) | V1 SDK'ya (`@opencode-ai/plugin ^1.18.3`) bağımlı; kurucusu yerleşik `explore`/`general` ajanlarını devre dışı bırakıyor — kısıtı ihlal ediyor. |
| `swarm-tools` | Bun + Ollama + ayrı CLI gerektiriyor; harici çalışma zamanı bağımlılığı. |
| `opencode-workflows` | 20+ ajan kuruyor; mevcut 266 ajanın üzerine yazma riski. |

Kendi yazımız yalnızca `@opencode/plugin@2.4.5` kullanıyor ve hiçbir şeyi devre dışı bırakmıyor.

## İlk sürümde bulunan hatalar

Test sırasında çıkan gerçek hatalar:

1. **Mesaj şekli yanlış varsayılmıştı.** V2 `{ type: 'assistant', content: [...] }` döndürüyor, `{ role, parts }` değil. İlk test boş metin döndürdü.
2. **Yapılandırma kurulum anında donduruluyordu.** `cfg()` her çağrıda yeniden okumaya çevrildi; limiter sınır değişince yeniden kuruluyor.
3. **Araç adları isim alanı olmadan çıkıyordu.** Açık `aegisSwarm_` öneki eklendi.
4. **`title` eksikse `undefined` görünüyordu.** `task N` yedeği eklendi.
5. **`roles` parametresi yok sayılıyordu.** `plan(task, onlyRoles)` artık süzüyor.
6. **`session.wait` 404 dönüyordu.** Doğru rota `/api/experimental/session/{id}/wait`.
7. **Yanıt filtresi yanlıştı.** `prompt` dönen id kullanıcı mesajınınki; asistan mesajı o id'den sonra aranmalı.
8. **`directory` argümanı motora geçmiyordu.** İşçiler yanlış dizine yazıyordu.
9. **Planner tam bir ajan oturumu açıyordu.** Araçlarla uğraşıp takılıyordu ve gereksiz on binlerce token öneki ödüyordu. Stateless üretim uç noktasına (`/api/experimental/generate/text`) geçildi: 7.5 saniye, temiz JSON, sıfır araç yükü.
10. **Eski parti kayıtları okunamıyordu.** v1 `{ batchID, results }`, v2 `{ id, tasks }` yazıyor. `normalizeBatch` ikisini de okur.
11. **Çakışma raporu sebep göstermiyordu.** Artık çakışan yolu ve hangi görevlerin talep ettiğini listeliyor.

## Tasarım kararları ve gerekçeleri

### Çekirdek taşımadan bağımsız

`createEngine({ driver, storage, log })` alır. Plugin `ctx` üzerinden, MCP sunucusu HTTP üzerinden konuşur. Aynı motor, aynı davranış. Bir taşımada düzeltilen hata diğerinde de düzelir.

### Planner oturum açmaz

Plan üretmek için araç, geçmiş veya oturum durumu gerekmez. Oturum açmak, tüm MCP araçlarının şemasını prompt'a yükler — bu kurulumda işçi başına ~87.000 input token. Plan için bu maliyet anlamsız. Stateless üretim aynı işi 7.5 saniyede ve birkaç yüz token'la yapıyor.

### Dosya sahipliği çakışınca dur, birleştirme

Yarım kalmış paralel yazma, hiç yazmamaktan daha kötü. Çakışma varsa parti `blocked` olur ve hiçbir işçi çalışmaz. Kullanıcıya üç net seçenek sunulur: planı düzelt, denetimi kapat, worktree izolasyonu aç.

### Kalıcı hatalar tekrar denenmez

401/403/402/404, kota ve "model planda yok" hataları tekrar denemek sadece kota yakar. `isRetryable` bu ayrımı metinden yapar; yeni sağlayıcı hataları eklerken bu liste korunmalı.

### Yapılandırma asla patlamaz

Bozuk JSON varsayılanlara düşer ve `aegisSwarm_status` uyarıyı gösterir. Bir yapılandırma hatası yüzünden eklentinin yüklenmemesi kabul edilemez.

## Doğrulama

### Birim testleri

41 test, sahte driver ile. Planlama, ayrıştırma, dosya sahipliği, eşzamanlılık, yeniden deneme, iptal, kalıcılık, geriye dönük şema uyumluluğu. Canlı servise dokunmaz, token harcamaz.

```
ℹ tests 41
ℹ pass 41
ℹ fail 0
```

### Canlı testler

| Test | Sonuç |
|---|---|
| MCP `doctor` | 632 model, 273 ajan, dört rol de geçerli |
| MCP `run` (2 dosya, plan verilmiş) | 2/2, 18 saniye, dosyalar doğru içerikle yazıldı |
| MCP `run` (planner yolu) | 2/2, 27 saniye, `plan: planner` |
| MCP `run` (4 işçi, sınır 3) | 4/4, 32 saniye, kuyruk çalıştı |
| MCP `run` (çakışan dosya) | `blocked`, 0 saniye, hiçbir dosya yazılmadı |
| Plugin `run` (3 işçi paralel) | 3/3, 18 saniye, üç dosya doğru |

Plugin yolu `aegisSwarm_run` aracı üzerinden gerçek servise karşı doğrulandı; üç eşzamanlı işçi üç ayrı dosyayı doğru yazdı.

## Bilinerek bırakılan sınırlar

- Worktree izolasyonu varsayılan kapalı; birleştirme otomatik değil.
- Planner bir LLM; kötü plan manuel `plan` ile ezilir.
- Kuyruk derinliği sınırsız (`maxTasks` pratikte sınırlar).
- Dağıtık çalışma yok; tüm işçiler aynı serviste.
- TUI'de canlı panel yok; durum araçla sorgulanır.

Bunlar eksiklik değil, kapsam kararı. Her biri README'de ve `skills/aegis-swarm/references/troubleshooting.md` içinde yazılı.
