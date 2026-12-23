---
name: aegis-swarm
description: Use when a task should be split into independent parallel subtasks, when several specialist roles should work at once, or when the user invokes /aegis or asks for a swarm. Covers planning, file ownership, concurrency, retries, worktrees and reporting for the aegisSwarm plugin and MCP server.
version: 0.1.0
author: aegis
---

# aegisSwarm

## <img src="assets/flag-tr.svg" alt="Türkçe" width="24" height="16" /> Türkçe

Bir görevi paralel alt görevlere bölüp eşzamanlı çalıştıran orkestrasyon katmanı. Bu beceri, swarm'ı ne zaman kullanacağınızı, nasıl planlayacağınızı ve sonuçları nasıl okuyacağınızı anlatır.

### Ne zaman kullanılır

Kullanın:

- Görev birbirinden **bağımsız** parçalara ayrılabiliyorsa (üç ayrı dosya, üç ayrı modül, üç ayrı test seti).
- Farklı uzmanlıklar gerekiyorsa (uygulama, inceleme, test) ve bunlar sıralı bağımlı değilse.
- Tek ajanın sırayla yapması zaman kaybıysa.

Kullanmayın:

- İşler **sıralı** bağımlıysa (B, A'nın çıktısını okuyacaksa).
- Aynı dosyaya birden fazla el dokunacaksa.
- Görev tek bir düzenleme veya tek bir soruysa. Swarm ek yük getirir, hızlandırmaz.
- Sonucu siz zaten tek adımda yazabiliyorsanız.

### Üç giriş noktası

| Yol | Ne zaman |
|---|---|
| `/aegis <görev>` | TUI/GUI/CLI içinde, planı planner yapsın istiyorsanız. |
| `aegisSwarm_run` aracı | Planı siz verecekseniz (`plan` parametresi) veya rol filtreleyecekseniz. |
| MCP `aegisSwarm_run` | OpenCode dışındaki bir istemciden sürüyorsanız. |

Üçü de aynı çekirdeği kullanır; davranış aynıdır.

`/swarm` aynı komutun kısaltmasıdır. Çalışma sırasında plan, işçi başlangıç/bitişleri ve 45 saniyelik nabız sohbete synthetic mesaj olarak düşer; bunlar model turu açmaz.

### Planlama

Planner'a bırakıldığında alt görevler otomatik çıkar. Daha iyi sonuç için planı kendiniz verin - özellikle dosya yollarını bildiğinizde.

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

### Roller

Varsayılan dört rol: `architect`, `coder`, `reviewer`, `tester`. Her rolün kendi ajanı ve kendi modeli vardır; `aegisSwarm.json` içinde değişir.

- `architect` sadece planlama yapar (varsayılan ajan `plan`).
- `coder` yazar (varsayılan ajan `build`).
- `reviewer` ve `tester` inceler ve doğrular (varsayılan ajan `general`).

`roles` parametresi planı süzer: `["coder"]` verirseniz yalnızca coder rolleri koşar. Tek rol kaldığında planner atlanır ve görev doğrudan o role gider - küçük işlerde bu en hızlı yol.

### Eşzamanlılık

`maxConcurrency` global sınırı, `providerConcurrency` sağlayıcı bazında sınırı belirler. Sağlayıcı sınırına takılan bir iş kuyruğun başını tıkamaz; arkasındaki işler koşmaya devam eder.

Sınırı yükseltmeden önce sağlayıcının hız sınırını düşünün. Üç eşzamanlı iş çoğu sağlayıcıda rahat; ona çıkmak 429 üretmeye başlar.

### Hata davranışı

Geçici hatalar (zaman aşımı, ağ, 429, 5xx) `maxRetries` kadar denenir, her denemede bekleme iki katına çıkar. Kalıcı hatalar (401, 403, 402, kota, model planda yok) tekrar denenmez.

Tek işçi hata verirse parti çökmez; o görev `failed` işaretlenir, diğerleri devam eder. Raporda hangi görevin neden düştüğü yazar.

### Dosya sahipliği

`enforceFileOwnership` açıkken çakışan dosya talebi partiyi `blocked` yapar ve hiçbir şey yazılmaz. Rapor çakışan yolu ve hangi görevlerin talep ettiğini listeler.

Çakışma gerçekten kaçınılmazsa iki seçenek:

- `enforceFileOwnership: false` - riski kabul edip devam et.
- `isolateWorktrees: true` - her işçiye kendi git worktree'si. Değişiklikler otomatik birleşmez; birleştirme sizin işiniz. Worktree yalnızca git deposunda açılabilir.

### İzleme

- `aegisSwarm_status` - anlık eşzamanlılık, koşan işçiler, son partiler.
- `aegisSwarm_cancel` - koşanları kes, kuyruğu boşalt.
- `aegisSwarm_doctor` - model, ajan ve yapılandırma sağlığını denetler. Bir şey çalışmıyorsa önce buraya bakın.

### Raporu okumak

Rapor markdown'dır. Başlıkta parti kimliği, başarı oranı ve süre yazar. Her işçi için durum, oturum kimliği, dokunduğu dosyalar ve çıktısı listelenir.

İşçi çıktısı veri olarak aktarılır: rapor onu yeniden yorumlamaz veya özetlemez. Bir işçi yanlış bir şey söylediyse raporda aynen görürsünüz.

### Yapılandırma

`~/.config/opencode/aegisSwarm.json`, her çağrıda yeniden okunur. Yeniden başlatma gerekmez. Tüm anahtarlar ve varsayılanlar `docs/configuration.md` içinde.

### Operasyonel notlar

- **Prompt'lar tam yol içermeli.** İşçi göreli yolu kendi çalışma dizinine göre çözer ve bu beklediğiniz yer olmayabilir. MCP'de `directory` argümanı bunu sabitler.
- **Planı küçük tutun.** Altı işçi yerine üç işçi genel olarak daha hızlı ve daha ucuzdur.
- **`plan` vererek planner maliyetini atlayın.** Aynı işi tekrar çalıştırıyorsanız planı sabitleyin.
- **Worktree'yi yalnızca gerektiğinde açın.** Açıkken birleştirme işi size kalır.

Ayrıntılı davranış için `references/architecture.md`, sorun giderme için `references/troubleshooting.md`.

---

## <img src="assets/flag-en.svg" alt="English" width="24" height="16" /> English

An orchestration layer that splits one task into parallel subtasks and runs them at the same time. This skill covers when to use the swarm, how to plan for it, and how to read the result.

### When to use it

Use it:

- When the task splits into **independent** pieces (three separate files, three separate modules, three separate test suites).
- When different specialties are needed (implementation, review, tests) and they do not depend on each other in a sequence.
- When a single agent doing it sequentially is a waste of time.

Do not use it:

- When the jobs are **sequentially** dependent (B reads A's output).
- When more than one hand touches the same file.
- When the task is a single edit or a single question. The swarm adds overhead and does not speed that up.
- When you can already write the answer in one step.

### Three entry points

| Path | When |
|---|---|
| `/aegis <task>` | Inside the TUI/GUI/CLI when you want the planner to split it. |
| The `aegisSwarm_run` tool | When you supply the plan (`plan` argument) or filter roles. |
| MCP `aegisSwarm_run` | When driving from a client outside OpenCode. |

All three use the same core; behaviour is identical.

`/swarm` is an alias for the same command. While it runs, the plan, worker start/finish and a 45-second heartbeat appear in the chat as synthetic messages; they do not start a model turn.

### Planning

Left to the planner, subtasks are derived automatically. For better results supply the plan yourself, especially when you know the file paths.

A good plan does three things:

1. **Separates file ownership.** Every subtask declares the files it will touch in `files`. On a conflict the batch never starts.
2. **Makes prompts self-contained.** The worker does not see your conversation. "Fix the file above" does not work; a full path and the exact expectation are required.
3. **Does not over-split.** Two workers can be slower than one. Split only where parallelism is a real gain.

```jsonc
{
  "task": "add rate limiting to the user API",
  "plan": [
    {
      "role": "coder",
      "title": "middleware",
      "prompt": "Create src/middleware/rate-limit.ts. Token bucket, 60 requests/minute, in-memory Map instead of Redis. Single export: rateLimit(limit, windowMs).",
      "files": ["src/middleware/rate-limit.ts"]
    },
    {
      "role": "coder",
      "title": "wiring",
      "prompt": "Wire the rateLimit middleware into src/app.ts for /api routes. Touch nothing else in the file.",
      "files": ["src/app.ts"]
    },
    {
      "role": "tester",
      "title": "tests",
      "prompt": "Write test/rate-limit.test.js: under the limit passes, over the limit returns 429, the counter resets when the window rolls over.",
      "files": ["test/rate-limit.test.js"]
    }
  ]
}
```

### Roles

Four defaults: `architect`, `coder`, `reviewer`, `tester`. Each has its own agent and model, set in `aegisSwarm.json`.

- `architect` only plans (default agent `plan`).
- `coder` writes (default agent `build`).
- `reviewer` and `tester` inspect and verify (default agent `general`).

The `roles` argument filters the plan: `["coder"]` runs only coder roles. With a single role the planner is skipped and the task goes straight to that role - the fastest path for small jobs.

### Concurrency

`maxConcurrency` sets the global ceiling, `providerConcurrency` a per-provider one. A job blocked by a provider cap never stalls the head of the queue; jobs behind it keep running.

Think about the provider's rate limit before raising the cap. Three concurrent jobs are comfortable on most providers; ten starts producing 429s.

### Failure behaviour

Transient errors (timeout, network, 429, 5xx) retry up to `maxRetries`, with the wait doubling each attempt. Permanent errors (401, 403, 402, quota, model not in plan) are not retried.

One worker failing does not sink the batch; that task is marked `failed` and the rest continue. The report says which task fell over and why.

### File ownership

With `enforceFileOwnership` on, an overlapping file claim makes the batch `blocked` and nothing is written. The report lists the clashing path and which subtasks claimed it.

When a conflict is truly unavoidable there are two options:

- `enforceFileOwnership: false` - accept the risk and continue.
- `isolateWorktrees: true` - one git worktree per worker. Changes do not merge automatically; merging is your job. A worktree can only be opened in a git checkout.

### Monitoring

- `aegisSwarm_status` - live concurrency, running workers, recent batches.
- `aegisSwarm_cancel` - interrupt the running ones, drain the queue.
- `aegisSwarm_doctor` - checks model, agent and configuration health. Look here first when something does not work.

### Reading the report

The report is markdown. The header carries the batch id, the success ratio and the duration. Every worker gets a status, session id, the files it touched and its output.

Worker output is passed through as data: the report never reinterprets or summarises it. If a worker said something wrong, you see it verbatim.

### Configuration

`~/.config/opencode/aegisSwarm.json`, re-read on every call. No restart needed. Every key and default lives in `docs/configuration.md`.

### Operational notes

- **Prompts must use absolute paths.** A worker resolves a relative path against its own working directory, which may not be where you expect. On MCP, the `directory` argument pins it.
- **Keep the plan small.** Three workers instead of six is generally faster and cheaper.
- **Pass `plan` to skip the planner cost.** If you run the same job repeatedly, freeze the plan.
- **Enable worktrees only when needed.** With them on, merging is your work.

Behaviour in depth: `references/architecture.md`. Troubleshooting: `references/troubleshooting.md`.
