---
name: aegis-swarm
description: Use when a task should be split into independent parallel subtasks, when several specialist roles should work at once, or when the user invokes /aegis or asks for a swarm. Covers planning, file ownership, concurrency, retries, worktrees and reporting for the aegisSwarm plugin and MCP server.
---

# aegisSwarm

Bir görevi paralel alt görevlere bölüp eşzamanlı çalıştıran orkestrasyon katmanı. Bu beceri, swarm'ı ne zaman kullanacağınızı, nasıl planlayacağınızı ve sonuçları nasıl okuyacağınızı anlatır.

## Ne zaman kullanılır

Kullanın:

- Görev birbirinden **bağımsız** parçalara ayrılabiliyorsa (üç ayrı dosya, üç ayrı modül, üç ayrı test seti).
- Farklı uzmanlıklar gerekiyorsa (uygulama, inceleme, test) ve bunlar sıralı bağımlı değilse.
- Tek ajanın sırayla yapması zaman kaybıysa.

Kullanmayın:

- İşler **sıralı** bağımlıysa (B, A'nın çıktısını okuyacaksa).
- Aynı dosyaya birden fazla el dokunacaksa.
- Görev tek bir düzenleme veya tek bir soruysa. Swarm ek yük getirir, hızlandırmaz.
- Sonucu siz zaten tek adımda yazabiliyorsanız.

## Üç giriş noktası

| Yol | Ne zaman |
|---|---|
| `/aegis <görev>` | TUI/GUI/CLI içinde, planı planner yapsın istiyorsanız. |
| `aegisSwarm_run` aracı | Planı siz verecekseniz (`plan` parametresi) veya rol filtreleyecekseniz. |
| MCP `aegisSwarm_run` | OpenCode dışındaki bir istemciden sürüyorsanız. |

Üçü de aynı çekirdeği kullanır; davranış aynıdır.

## Planlama

Planner'a bırakıldığında alt görevler otomatik çıkar. Daha iyi sonuç için planı kendiniz verin — özellikle dosya yollarını bildiğinizde.

İyi bir plan üç şeyi yapar:

1. **Dosya sahipliğini ayırır.** Her alt görev hangi dosyalara dokunacağını `files` içinde söyler. Çakışma varsa parti hiç başlamaz.
2. **Prompt'ları kendi kendine yeter.** İşçi sizin konuşmanızı görmez. "Yukarıdaki dosyayı düzelt" işe yaramaz; tam yol ve tam beklenti gerekir.
3. **Gereksiz bölmez.** İki işçi tek işçiden yavaş olabilir. Paralelliğin gerçekten kazanç olduğu yerlerde bölün.

```jsonc
{
  "task": "kullanıcı API'sine rate limit ekle",
  "plan": [
    {
      "role": "coder",
      "title": "middleware",
      "prompt": "src/middleware/rate-limit.ts oluştur. Token bucket, 60 istek/dakika, Redis yerine bellek içi Map. Dışa açılan tek fonksiyon: rateLimit(limit, windowMs).",
      "files": ["src/middleware/rate-limit.ts"]
    },
    {
      "role": "coder",
      "title": "wiring",
      "prompt": "src/app.ts içinde rateLimit middleware'ini /api rotalarına bağla. Dosyanın geri kalanına dokunma.",
      "files": ["src/app.ts"]
    },
    {
      "role": "tester",
      "title": "tests",
      "prompt": "test/rate-limit.test.js yaz: sınır altı geçer, sınır üstü 429 döner, pencere kayınca sayaç sıfırlanır.",
      "files": ["test/rate-limit.test.js"]
    }
  ]
}
```

## Roller

Varsayılan dört rol: `architect`, `coder`, `reviewer`, `tester`. Her rolün kendi ajanı ve kendi modeli vardır; `aegisSwarm.json` içinde değişir.

- `architect` sadece planlama yapar (varsayılan ajan `plan`).
- `coder` yazar (varsayılan ajan `build`).
- `reviewer` ve `tester` inceler ve doğrular (varsayılan ajan `general`).

`roles` parametresi planı süzer: `["coder"]` verirseniz yalnızca coder rolleri koşar. Tek rol kaldığında planner atlanır ve görev doğrudan o role gider — küçük işlerde bu en hızlı yol.

## Eşzamanlılık

`maxConcurrency` global sınırı, `providerConcurrency` sağlayıcı bazında sınırı belirler. Sağlayıcı sınırına takılan bir iş kuyruğun başını tıkamaz; arkasındaki işler koşmaya devam eder.

Sınırı yükseltmeden önce sağlayıcının hız sınırını düşünün. Üç eşzamanlı iş çoğu sağlayıcıda rahat; ona çıkmak 429 üretmeye başlar.

## Hata davranışı

Geçici hatalar (zaman aşımı, ağ, 429, 5xx) `maxRetries` kadar denenir, her denemede bekleme iki katına çıkar. Kalıcı hatalar (401, 403, 402, kota, model planda yok) tekrar denenmez.

Tek işçi hata verirse parti çökmez; o görev `failed` işaretlenir, diğerleri devam eder. Raporda hangi görevin neden düştüğü yazar.

## Dosya sahipliği

`enforceFileOwnership` açıkken çakışan dosya talebi partiyi `blocked` yapar ve hiçbir şey yazılmaz. Rapor çakışan yolu ve hangi görevlerin talep ettiğini listeler.

Çakışma gerçekten kaçınılmazsa iki seçenek:

- `enforceFileOwnership: false` — riski kabul edip devam et.
- `isolateWorktrees: true` — her işçiye kendi git worktree'si. Değişiklikler otomatik birleşmez; birleştirme sizin işiniz.

## İzleme

- `aegisSwarm_status` — anlık eşzamanlılık, koşan işçiler, son partiler.
- `aegisSwarm_cancel` — koşanları kes, kuyruğu boşalt.
- `aegisSwarm_doctor` — model, ajan ve yapılandırma sağlığını denetler. Bir şey çalışmıyorsa önce buraya bakın.

## Raporu okumak

Rapor markdown'dır. Başlıkta parti kimliği, başarı oranı ve süre yazar. Her işçi için durum, oturum kimliği, dokunduğu dosyalar ve çıktısı listelenir.

İşçi çıktısı veri olarak aktarılır: rapor onu yeniden yorumlamaz veya özetlemez. Bir işçi yanlış bir şey söylediyse raporda aynen görürsünüz.

## Yapılandırma

`~/.config/opencode/aegisSwarm.json`, her çağrıda yeniden okunur. Yeniden başlatma gerekmez. Tüm anahtarlar ve varsayılanlar `README.md` içinde.

## Operasyonel notlar

- **Prompt'lar tam yol içermeli.** İşçi göreli yolu kendi çalışma dizinine göre çözer ve bu beklediğiniz yer olmayabilir.
- **Planı küçük tutun.** Altı işçi yerine üç işçi genelde daha hızlı ve daha ucuzdur.
- **`plan` vererek planner maliyetini atlayın.** Aynı işi tekrar çalıştırıyorsanız planı sabitleyin.
- **Worktree'yi yalnızca gerektiğinde açın.** Açıkken birleştirme işi size kalır.

Ayrıntılı davranış için `references/architecture.md`, sorun giderme için `references/troubleshooting.md`.
