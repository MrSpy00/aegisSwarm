# Yapılandırma / Configuration

Dosya / File: `~/.config/opencode/aegisSwarm.json`. Her çağrıda yeniden okunur / re-read on every call.

Farklı bir yol için / Different path: `AEGIS_SWARM_CONFIG`.

Hiçbiri zorunlu değil. Dosya yoksa varsayılanlar kullanılır. Dosya bozuksa varsayılanlara düşülür ve `aegisSwarm_status` uyarıyı gösterir.
No key is required. A missing file means defaults. A malformed file falls back to defaults and `aegisSwarm_status` reports the warning.

---

## <img src="../assets/flag-tr.svg" alt="Türkçe" width="24" height="16" /> Türkçe

### Üst düzey anahtarlar

| Anahtar | Varsayılan | Ne yapar |
|---|---|---|
| `enabled` | `true` | `false` iken eklenti hiçbir araç kaydetmez. |
| `maxConcurrency` | `3` | Aynı anda koşan işçi sayısı, tüm roller toplamı. Üst sınır 64. |
| `timeoutMs` | `900000` | İşçi başına duvar saati sınırı (ms). Üst sınır 24 saat. Süre aşımı yeniden denenmez. |
| `maxRetries` | `1` | İlk hatadan sonra ek deneme sayısı. Üst sınır 10. Yalnızca geçici hatalar (ağ, 429, 5xx) için. |
| `retryDelayMs` | `2000` | Yeniden deneme tabanı. Her denemede iki katına çıkar. Üst sınır 60 sn. |
| `isolateWorktrees` | `false` | Her işçiye kendi git worktree'si. |
| `maxTasks` | `8` | Tek partide en fazla alt görev. Üst sınır 64. |
| `keepBatches` | `25` | Saklanan parti kaydı. Aşılınca en eski silinir. Üst sınır 1000. |
| `enforceFileOwnership` | `true` | Çakışan dosya talebinde partiyi durdur. |
| `providerConcurrency` | `{}` | Sağlayıcı adı → eşzamanlı iş sınırı. |
| `roles` | dört rol | Rol tanımları. |
| `defaultPlan` | `["coder"]` | Planner başarısız olduğunda kullanılacak yedek rol; boş liste geçersiz. |

Sayısal değerler sessizce kırpılır: geçersiz, sıfır veya negatif bir değer varsayılana döner. Yükleme hiçbir zaman patlamaz.

### Rol tanımı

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

Model kimliği sağlayıcının listelediği kimlikle birebir eşleşmelidir; `-latest` gibi bir sonek otomatik eklenmez. Gerçek kontrol `aegisSwarm_doctor` rol satırlarıdır.

### Sağlayıcı sınırları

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

### Dosya sahipliği

`enforceFileOwnership: true` iken motor iki tür çakışma arar:

- İki görev aynı dosyayı talep ediyor.
- Biri bir dizini, diğeri o dizinin içindeki dosyayı talep ediyor.

Çakışma bulunursa parti `blocked` olur ve **hiçbir işçi çalışmaz**. Bu bilerek yapılmıştır: yarım kalmış paralel yazma, hiç yazmamaktan daha kötüdür.

Denetim parti içidir; aynı dizinde eşzamanlı iki parti birbirinin dosya taleplerini görmez. Bir parti koşarken aynı dizinde ikincisini başlatmayın.

Kapatmak riski kabul etmek demektir. Alternatif `isolateWorktrees: true`.

### Worktree izolasyonu

Açıkken her işçi kendi çalışma ağacında çalışır ve prompt'a worktree yolu eklenir:

```
[You are working in your own git worktree at <yol>. Commit nothing; leave your changes in the working tree.]
```

Değişiklikler otomatik birleştirilmez. Raporda `worktree:` satırı hangi işçinin nerede çalıştığını gösterir, `files:` satırı hangi dosyalara dokunduğunu.

Worktree yalnızca git deposu olan bir dizinde açılabilir. Depo olmayan bir dizinde `isolateWorktrees: true` hata verir; bu durumda kapalı bırakın.

Kapalıyken tüm işçiler aynı dizinde çalışır; bu yüzden dosya sahipliği denetimi önemlidir.

### Planner

`architect` rolü planlamadan sorumludur. Planlama stateless üretim ucunu kullanır: oturum açmaz, araç yüklemez.

Planner şu durumlarda atlanır:

- `roles` tek rol bırakıyorsa.
- Çağrıda `plan` verildiyse.
- `architect` rolü yapılandırmadan silinmişse.

Planner başarısız olursa tek görevlik yedeğe düşülür ve raporda `plan: fallback` görünür.

### Ortam değişkenleri

| Değişken | Ne yapar |
|---|---|
| `AEGIS_SWARM_CONFIG` | Yapılandırma dosyasının tam yolu. |
| `AEGIS_SWARM_SERVICE` | MCP sunucusunun kullanacağı `service.json` yolu. |
| `OPENCODE_CONFIG_DIR` | Kurulum betiğinin kullanacağı OpenCode yapılandırma kökü. |
| `XDG_STATE_HOME` | Servis kaydının aranacağı kök (varsayılan `~/.local/state`). |

### Örnekler

#### Ucuz ve hızlı: tek rol, planner yok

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

#### Güvenli: worktree izolasyonu, düşük eşzamanlılık

```jsonc
{
  "maxConcurrency": 2,
  "isolateWorktrees": true,
  "enforceFileOwnership": true
}
```

Paralel yazma riski sıfıra yakın; birleştirme işi size kalır.

#### Uzun işler: cömert zaman aşımı, tek deneme

```jsonc
{
  "timeoutMs": 3600000,
  "maxRetries": 0,
  "keepBatches": 50
}
```

Bir saatlik işler için. Yeniden deneme kapalı çünkü bir saatlik bir işi tekrar çalıştırmak pahalı.

#### Sağlayıcı karışık: iki model, iki sınır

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

### Varsayılan model nasıl çözülür

`model: null` bırakılan rol, o konumdaki varsayılan modeli kullanır. Motor bunu taşımadan bağımsız olarak sorar:

- Plugin: `model.default()` (konumun çözdüğü seçim).
- MCP: `GET /api/model/default`.

`model.list()` ilk elemanı **değildir**; o listenin alfabetik ilkidir. Bu ayrım önemli: yanlış olan kullanılırsa işçiler kullanıcının seçmediği bir modelle koşar.

---

## <img src="../assets/flag-en.svg" alt="English" width="24" height="16" /> English

### Top-level keys

| Key | Default | What it does |
|---|---|---|
| `enabled` | `true` | When `false` the plugin registers no tools. |
| `maxConcurrency` | `3` | Concurrent workers across all roles. Max 64. |
| `timeoutMs` | `900000` | Per-worker wall clock limit in ms. Max 24 hours. A timeout is not retried. |
| `maxRetries` | `1` | Extra attempts after the first failure. Max 10. Transient errors only (network, 429, 5xx). |
| `retryDelayMs` | `2000` | Retry backoff base, doubles each attempt. Max 60 s. |
| `isolateWorktrees` | `false` | Give every worker its own git worktree. |
| `maxTasks` | `8` | Ceiling on subtasks per batch. Max 64. |
| `keepBatches` | `25` | Stored batch records; oldest pruned beyond this. Max 1000. |
| `enforceFileOwnership` | `true` | Stop the batch on overlapping file claims. |
| `providerConcurrency` | `{}` | Provider name → concurrent job ceiling. |
| `roles` | four roles | Role definitions. |
| `defaultPlan` | `["coder"]` | Fallback role when planning fails; an empty list is invalid. |

Numeric values are clamped silently: an invalid, zero or negative value reverts to the default. Loading never throws.

### Role definition

Every role accepts:

| Field | Default | What it does |
|---|---|---|
| `agent` | `build` | The OpenCode agent the session uses. |
| `model` | `null` | A model as `provider/model`. `null` uses the session default. |
| `timeoutMs` | top level | Timeout for this role. |
| `maxRetries` | top level | Retry count for this role. |
| `retryDelayMs` | top level | Backoff base for this role. |
| `isolateWorktree` | top level | Worktree isolation for this role. |

A role value overrides the top-level one. Give the `tester` role 30 minutes while everything else stays at 15:

```jsonc
{
  "timeoutMs": 900000,
  "roles": {
    "coder": { "agent": "build", "model": null },
    "tester": { "agent": "general", "model": null, "timeoutMs": 1800000 }
  }
}
```

Model variants are supported:

```jsonc
{ "model": "commandcode/deepseek/deepseek-v4.1-flash#default" }
```

A model reference must match the provider's listed ID exactly; a suffix such as `-latest` is not implied. The `aegisSwarm_doctor` role lines are the real check.

### Provider caps

`providerConcurrency` adds a ceiling below the global one. Put a provider's rate limit here when you know it:

```jsonc
{
  "maxConcurrency": 6,
  "providerConcurrency": {
    "commandcode": 3,
    "opencode": 3
  }
}
```

A job blocked by a provider cap does **not** stall the head of the queue. The engine walks the queue, finds a job it can run, and runs it. A slow provider never holds up a fast one.

### File ownership

With `enforceFileOwnership: true` the engine looks for two kinds of conflict:

- Two subtasks claim the same file.
- One claims a directory while another claims a file inside it.

On a conflict the batch becomes `blocked` and **no worker runs**. This is deliberate: a half-finished parallel write is worse than no write.

The check is per batch; two batches running in the same directory do not see each other's claims. Do not start a second batch in the same directory while one is running.

Turning it off accepts the risk. The alternative is `isolateWorktrees: true`.

### Worktree isolation

When on, every worker runs in its own working tree and the prompt gains a line:

```
[You are working in your own git worktree at <path>. Commit nothing; leave your changes in the working tree.]
```

Changes are not merged automatically. The report's `worktree:` line shows where a worker ran, `files:` shows what it touched.

A worktree can only be created for a git checkout. Setting `isolateWorktrees: true` in a non-repo directory fails; leave it off there.

When off, all workers share one directory, which is why the file ownership check matters.

### Planner

The `architect` role owns planning. Planning uses the stateless generation endpoint: no session, no tools.

The planner is skipped when:

- `roles` narrows the run to a single role.
- The call passes `plan`.
- The `architect` role was removed from configuration.

If planning fails the engine falls back to a single task and the report shows `plan: fallback`.

### Environment variables

| Variable | What it does |
|---|---|
| `AEGIS_SWARM_CONFIG` | Absolute path to the config file. |
| `AEGIS_SWARM_SERVICE` | `service.json` path the MCP server should use. |
| `OPENCODE_CONFIG_DIR` | OpenCode config root for the install script. |
| `XDG_STATE_HOME` | Root searched for the service registration (default `~/.local/state`). |

### Examples

#### Cheap and fast: one role, no planner

```jsonc
{
  "maxConcurrency": 4,
  "defaultPlan": ["coder"],
  "roles": {
    "coder": { "agent": "build", "model": "commandcode/deepseek/deepseek-v4.1-flash" }
  }
}
```

With a single role the planner never runs. Every `/aegis` opens one worker directly.

#### Safe: worktree isolation, low concurrency

```jsonc
{
  "maxConcurrency": 2,
  "isolateWorktrees": true,
  "enforceFileOwnership": true
}
```

Parallel write risk near zero; merging is on you.

#### Long jobs: generous timeout, no retry

```jsonc
{
  "timeoutMs": 3600000,
  "maxRetries": 0,
  "keepBatches": 50
}
```

For hour-long work. Retries are off because re-running an hour of work is expensive.

#### Mixed providers: two models, two caps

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

Planning and writing on the paid model, review and test on the free one. The provider caps never exceed the global cap.

### How the default model resolves

A role left at `model: null` uses the default model at that location. The engine asks per transport:

- Plugin: `model.default()` (the selection the location resolves to).
- MCP: `GET /api/model/default`.

It is **not** the first element of `model.list()`; that is the alphabetical first entry. The distinction matters: the wrong one makes workers run on a model the user never picked.
