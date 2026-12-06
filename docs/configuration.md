# Yapılandırma

Tüm anahtarlar, varsayılanlar ve ne işe yaradıkları.

Dosya: `~/.config/opencode/aegisSwarm.json`. Her çağrıda yeniden okunur.

Farklı bir yol için: `AEGIS_SWARM_CONFIG` ortam değişkeni.

Hiçbiri zorunlu değil. Dosya yoksa varsayılanlar kullanılır. Dosya bozuksa varsayılanlara düşülür ve `aegisSwarm_status` uyarıyı gösterir.

## Üst düzey anahtarlar

| Anahtar | Varsayılan | Ne yapar |
|---|---|---|
| `enabled` | `true` | `false` iken eklenti hiçbir araç kaydetmez. |
| `maxConcurrency` | `3` | Aynı anda koşan işçi sayısı, tüm roller toplamı. Üst sınır 64. |
| `timeoutMs` | `900000` | İşçi başına duvar saati sınırı (ms). Üst sınır 24 saat. |
| `maxRetries` | `1` | İlk hatadan sonra ek deneme sayısı. Üst sınır 10. |
| `retryDelayMs` | `2000` | Yeniden deneme tabanı. Her denemede iki katına çıkar. |
| `isolateWorktrees` | `false` | Her işçiye kendi git worktree'si. |
| `maxTasks` | `8` | Tek partide en fazla alt görev. Üst sınır 64. |
| `keepBatches` | `25` | Saklanan parti kaydı. Aşılınca en eski silinir. |
| `enforceFileOwnership` | `true` | Çakışan dosya talebinde partiyi durdur. |
| `providerConcurrency` | `{}` | Sağlayıcı adı → eşzamanlı iş sınırı. |
| `roles` | dört rol | Rol tanımları. |
| `defaultPlan` | `["coder"]` | Hangi rollerin kullanılacağı; boş liste geçersiz. |

Sayısal değerler sessizce kırpılır: geçersiz, sıfır veya negatif bir değer varsayılana döner. Yükleme hiçbir zaman patlamaz.

## Rol tanımı

Her rol şu alanları alır:

| Alan | Varsayılan | Ne yapar |
|---|---|---|
| `agent` | `build` | Oturumun kullanacağı OpenCode ajanı. |
| `model` | `null` | `provider/model` biçiminde model. `null` oturumun varsayılanını kullanır. |
| `timeoutMs` | üst düzey | Bu rol için zaman aşımı. |
| `maxRetries` | üst düzey | Bu rol için yeniden deneme sayısı. |
| `retryDelayMs` | üst düzey | Bu rol için geri çekilme tabanı. |
| `isolateWorktree` | üst düzey | Bu rol için worktree izolasyonu. |

Rol değeri üst düzey değeri ezer. Örneğin `tester` rolüne 30 dakikalık zaman aşımı verirken diğerleri 15 dakikada kalabilir:

```jsonc
{
  "timeoutMs": 900000,
  "roles": {
    "coder": { "agent": "build", "model": null },
    "tester": { "agent": "general", "model": null, "timeoutMs": 1800000 }
  }
}
```

Model varyantı desteklenir:

```jsonc
{ "model": "commandcode/deepseek/deepseek-v4.1-flash#default" }
```

## Sağlayıcı sınırları

`providerConcurrency` global sınırın altında ek bir sınır koyar. Sağlayıcının hız sınırını biliyorsanız buraya yazın:

```jsonc
{
  "maxConcurrency": 6,
  "providerConcurrency": {
    "commandcode": 3,
    "opencode": 3
  }
}
```

Sağlayıcı sınırına takılan bir iş kuyruğun başını **tıkamaz**. Motor kuyruğu tarar, uygun işi bulur ve onu çalıştırır. Yani yavaş bir sağlayıcı hızlıyı bekletmez.

## Dosya sahipliği

`enforceFileOwnership: true` iken motor iki tür çakışma arar:

- İki görev aynı dosyayı talep ediyor.
- Biri bir dizini, diğeri o dizinin içindeki dosyayı talep ediyor.

Çakışma bulunursa parti `blocked` olur ve **hiçbir işçi çalışmaz**. Bu bilerek yapılmıştır: yarım kalmış paralel yazma, hiç yazmamaktan daha kötüdür.

Kapatmak riski kabul etmek demektir. Alternatif `isolateWorktrees: true`.

## Worktree izolasyonu

Açıkken her işçi kendi çalışma ağacında çalışır ve prompt'a worktree yolu eklenir:

```
[You are working in your own git worktree at <yol>. Commit nothing; leave your changes in the working tree.]
```

Değişiklikler otomatik birleştirilmez. Raporda `worktree:` satırı hangi işçinin nerede çalıştığını gösterir, `files:` satırı hangi dosyalara dokunduğunu.

Kapalıyken tüm işçiler aynı dizinde çalışır; bu yüzden dosya sahipliği denetimi önemlidir.

## Planner

`architect` rolü planlamadan sorumludur. Planlama stateless üretim uç noktasını kullanır: oturum açmaz, araç yüklemez.

Planner şu durumlarda atlanır:

- `roles` tek rol bırakıyorsa.
- Çağrıda `plan` verildiyse.
- `architect` rolü yapılandırmadan silinmişse.

Planner başarısız olursa tek görevlik yedeğe düşülür ve raporda `plan: fallback` görünür.

## Ortam değişkenleri

| Değişken | Ne yapar |
|---|---|
| `AEGIS_SWARM_CONFIG` | Yapılandırma dosyasının tam yolu. |
| `AEGIS_SWARM_SERVICE` | MCP sunucusunun kullanacağı `service.json` yolu. |
| `OPENCODE_CONFIG_DIR` | Kurulum betiğinin kullanacağı OpenCode yapılandırma kökü. |
| `XDG_STATE_HOME` | Servis kaydının aranacağı kök (varsayılan `~/.local/state`). |

## Örnekler

### Ucuz ve hızlı: tek rol, planner yok

```jsonc
{
  "maxConcurrency": 4,
  "defaultPlan": ["coder"],
  "roles": {
    "coder": { "agent": "build", "model": "commandcode/deepseek/deepseek-v4.1-flash" }
  }
}
```

Tek rol kaldığı için planner hiç çağrılmaz. Her `/aegis` doğrudan bir işçi açar.

### Güvenli: worktree izolasyonu, düşük eşzamanlılık

```jsonc
{
  "maxConcurrency": 2,
  "isolateWorktrees": true,
  "enforceFileOwnership": true
}
```

Paralel yazma riski sıfıra yakın; birleştirme işi size kalır.

### Uzun işler: cömert zaman aşımı, tek deneme

```jsonc
{
  "timeoutMs": 3600000,
  "maxRetries": 0,
  "keepBatches": 50
}
```

Bir saatlik işler için. Yeniden deneme kapalı çünkü bir saatlik bir işi tekrar çalıştırmak pahalı.

### Sağlayıcı karışık: iki model, iki sınır

```jsonc
{
  "maxConcurrency": 5,
  "providerConcurrency": { "commandcode": 3, "opencode": 2 },
  "roles": {
    "architect": { "agent": "plan", "model": "commandcode/deepseek/deepseek-v4.1-flash" },
    "coder": { "agent": "build", "model": "commandcode/deepseek/deepseek-v4.1-flash" },
    "reviewer": { "agent": "general", "model": "opencode/deepseek-v4.1-flash-free" },
    "tester": { "agent": "general", "model": "opencode/deepseek-v4.1-flash-free" }
  }
}
```

Planlama ve yazma ücretli modelde, inceleme ve test ücretsiz modelde. Sağlayıcı sınırları toplamı global sınırı aşmıyor.
