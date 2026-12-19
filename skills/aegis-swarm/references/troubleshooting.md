# Sorun giderme / Troubleshooting

Belirtiye göre arayın. Her giriş gerçek bir hata modu ve onun nedeni.
Search by symptom. Every entry is a real failure mode and its cause.

---

## <img src="../assets/flag-tr.svg" alt="Türkçe" width="24" height="16" /> Türkçe

### "aegisSwarm error: OpenCode service not found"

MCP sunucusu yerel servisi bulamıyor.

1. OpenCode'un bir kez çalışmış olması gerekir; servis kaydı ilk açılışta yazılır.
2. Kayıt dosyasının yolunu kontrol edin: `~/.local/state/opencode/service.json` (Windows'ta `%USERPROFILE%\.local\state\opencode\service.json`).
3. Farklı bir konumdaysa `AEGIS_SWARM_SERVICE` ortam değişkenine tam yolu verin.

### "session create returned no id"

Servis cevap verdi ama beklenen alan yok. Genellikle sürüm uyuşmazlığı. `aegisSwarm_doctor` servis sürümünü yazar; eklentinin hedeflediği API ile karşılaştırın.

### Her işçi "403 MODEL_NOT_IN_PLAN" ile düşüyor

Seçili model sağlayıcı planında yok. Bu kalıcı bir hatadır, tekrar denenmez (doğru davranış).

`aegisSwarm_doctor` çıktısında `role:*` satırlarına bakın. `FAIL` görünen rolün modeli gerçekten kullanılabilir değil. `aegisSwarm.json` içinde o rolü çalışan bir modele çevirin veya `null` bırakıp oturumun varsayılanını kullanın.

### İşçi "plan" ajanında çalışıp dosya yazamıyor

Rolü `plan` ajanına bağlıysa (varsayılan `architect` öyle) o işçi salt-okunurdur: plan dizini dışına dosya yazamaz, raporu dosya yerine metin olarak döner.

Motor artık `plan` ajanına bağlı rolleri planner'a işçi olarak vermez. Ama `plan` parametresiyle elle verirseniz aynı duvara çarparsınız. Yazma işini `build` ajanına bağlı bir role (`coder`) verin.

### "BLOCKED: file ownership overlaps"

Planner iki alt göreve aynı dosyayı verdi. Bu bir hata değil, koruma.

Üç çözüm:

1. **Planı kendiniz verin** - dosya sınırlarını siz bilirsiniz.
2. **`enforceFileOwnership: false`** - riski kabul edip devam edin.
3. **`isolateWorktrees: true`** - her işçi kendi worktree'sinde; birleştirme size kalır.

### İşçiler yanlış dizine yazıyor

Prompt göreli yol içeriyorsa işçi onu kendi çalışma dizinine göre çözer. İki çözüm:

- Prompt'ta **tam yol** verin.
- `aegisSwarm_run` çağrısında `directory` parametresini ayarlayın (MCP) veya eklentide oturumun dizinini kullanın.

### Planner çok yavaş veya saçmalıyor

Planner bir LLM'dir. Üç şey yardımcı olur:

- **`plan` verin.** Planner hiç çağrılmaz. Tekrar eden işlerde en büyük kazanç bu.
- **`roles` daraltın.** Tek rol kalırsa planner tamamen atlanır.
- **`maxTasks` düşürün.** Daha az, daha büyük alt görev genelde daha iyi plan demek.

Planner cevabı ayrıştırılamazsa motor tek görevlik yedeğe düşer. Raporda `plan: fallback` görürsünüz - bu, planner'ın işe yaramadığı anlamına gelir, sessiz bir hata değil.

### 429 / rate limit fırtınası

`maxConcurrency` ve `providerConcurrency` toplamı sağlayıcının toleransını aşıyor. Global sınırı 2-3'e, sağlayıcı sınırını aynı değere çekin.

Not: 429 yeniden denenebilir sayılır, yani sınır çok yüksekse motor hatayı tekrar tekrar dener ve durumu kötüleştirir. Sınırı düşürmek tek gerçek çözüm.

### Parti takılı kaldı

`aegisSwarm_status` ile koşan işçilere bakın. Uzun süredir aynı işçi duruyorsa:

1. `aegisSwarm_cancel` ile kesin.
2. `timeoutMs` değerinin iş için yeterli olduğundan emin olun. Varsayılan 15 dakika; büyük refactor'lar için artırın.

İptal, koşan oturumları keser ve kuyruğu boşaltır. Yarım kalan dosya değişiklikleri kalabilir; bunları sizin temizlemeniz gerekir. İşçinin başlattığı alt süreçler (curl, python vb.) otomatik öldürülmez; kontrol edin.

### Yapılandırma değişikliği etkisiz

Dosya her çağrıda yeniden okunur, yani kaydetmeniz yeterli. Yine de etkisizse:

- `aegisSwarm_status` çıktısındaki `config warning` satırına bakın. JSON bozuksa motor varsayılanlara düşer ve bunu orada söyler.
- Yolun doğru olduğundan emin olun: `~/.config/opencode/aegisSwarm.json`. Farklı bir yol için `AEGIS_SWARM_CONFIG`.

### Eski partiler "undefined" görünüyordu

v1 kayıt şeması (`batchID` / `results`) ile v2 (`id` / `tasks`) farklıydı. `normalizeBatch` artık ikisini de okur. Görürseniz eklenti güncellenmemiş demektir; `node scripts/install.mjs` çalıştırıp `/reload` yapın.

### İşçi boş çıktı döndürüyor

Model araç çağrısı yapıp metin üretmeden bitmiş olabilir. Bu durumda motor bunu başarısız sayar ve yeniden dener (geçici hataysa).

Sürekli oluyorsa prompt çok belirsizdir: işçi ne yapacağını bilemiyor. Prompt'a beklenen çıktıyı açıkça yazın ("dosyayı oluştur ve tek satırda onayla").

### Worktree açıkken değişiklikler kayboldu

Bu beklenen davranış. `isolateWorktrees: true` her işçiye ayrı çalışma ağacı verir; değişiklikler ana ağaca otomatik geçmez. `task.diff` alanı hangi dosyaların değiştiğini gösterir; birleştirme sizin adımınız.

### Worktree oluşturulamıyor

`isolateWorktrees: true` yalnızca git deposu olan bir dizinde çalışır. Depo olmayan bir dizinde API "not a checkout of this project that supports worktrees" hatası verir. O dizinde worktree izolasyonunu kapatın.

### İşçiler seçmediğim modelde koşuyor

`model: null` bırakılan her rol, konumun **varsayılan** modelini kullanır. Plugin bunu `model.default()` ile, MCP `GET /api/model/default` ile sorar. `model.list()` ilk elemanı alfabetik ilk modeldir ve doğru cevap değildir; bu yol eski sürümlerde kullanılıyordu.

Rolün modelini açıkça yazmak en güvenilir çözümdür:

```jsonc
"coder": { "agent": "build", "model": "commandcode/deepseek/deepseek-v4.1-flash" }
```

### Hiçbir şey çalışmıyor, hata da yok

Sırayla:

1. `aegisSwarm_doctor` - yapılandırma, model, ajan.
2. `opencode plugin list` - eklenti yüklü mü.
3. `/reload` - yapılandırmayı yeniden oku.
4. `npm run smoke` - MCP tarafını ayrı test et.
5. `npm test` - çekirdek sağlam mı.

Çekirdek testleri geçiyorsa sorun transport'tadır; geçmiyorsa çekirdektedir. Bu ayrım hata ayıklamayı yarıya indirir.

---

## <img src="../assets/flag-en.svg" alt="English" width="24" height="16" /> English

### "aegisSwarm error: OpenCode service not found"

The MCP server cannot find the local service.

1. OpenCode must have run at least once; the service registration is written on first launch.
2. Check the record path: `~/.local/state/opencode/service.json` (`%USERPROFILE%\.local\state\opencode\service.json` on Windows).
3. If it lives elsewhere, point `AEGIS_SWARM_SERVICE` at the full path.

### "session create returned no id"

The service answered but the expected field is missing. Usually a version mismatch. `aegisSwarm_doctor` prints the service version; compare it with the API the plugin targets.

### Every worker fails with "403 MODEL_NOT_IN_PLAN"

The chosen model is not in the provider's plan. This is permanent and is not retried (correct behaviour).

Look at the `role:*` lines in `aegisSwarm_doctor`. The role showing `FAIL` is genuinely unusable. Point it at a working model in `aegisSwarm.json`, or leave it `null` to use the session default.

### A worker runs under the `plan` agent and cannot write files

A role bound to the `plan` agent (the default `architect`) is read-only: it cannot create files outside the plan directory, so its report comes back as text instead of a file.

The engine no longer offers `plan`-agent roles to the planner as workers. A `plan` you supply yourself can still hit the same wall. Give writing work to a role bound to the `build` agent (`coder`).

### "BLOCKED: file ownership overlaps"

The planner gave two subtasks the same file. This is protection, not a failure.

Three fixes:

1. **Supply the plan yourself** - you know the file boundaries.
2. **`enforceFileOwnership: false`** - accept the risk and continue.
3. **`isolateWorktrees: true`** - each worker in its own worktree; merging is on you.

### Workers write to the wrong directory

A relative path in the prompt resolves against the worker's own working directory. Two fixes:

- Use **absolute paths** in the prompt.
- Set the `directory` argument on the `aegisSwarm_run` call (MCP), or rely on the session directory in the plugin.

### The planner is slow or produces nonsense

The planner is an LLM. Three things help:

- **Pass `plan`.** The planner is never called. The biggest win on repeated work.
- **Narrow `roles`.** A single remaining role skips the planner entirely.
- **Lower `maxTasks`.** Fewer, larger subtasks usually means a better plan.

When the planner reply cannot be parsed the engine falls back to a single task. The report shows `plan: fallback` - that means the planner did not work, not that something failed silently.

### 429 / rate-limit storm

`maxConcurrency` plus `providerConcurrency` exceeds what the provider tolerates. Drop the global cap to 2-3 and the provider cap to the same value.

Note that 429 counts as retryable, so a cap set too high makes the engine retry repeatedly and dig itself deeper. Lowering the cap is the only real fix.

### The batch is stuck

Check the running workers with `aegisSwarm_status`. If one worker has sat there a long time:

1. Cut it with `aegisSwarm_cancel`.
2. Make sure `timeoutMs` is enough for the job. Default is 15 minutes; raise it for large refactors.

Cancel interrupts running sessions and drains the queue. Half-finished file changes may remain; cleaning those up is your step. Child processes a worker started (curl, python, ...) are not killed automatically; check for them.

### A configuration change has no effect

The file is re-read on every call, so saving is enough. If it still has no effect:

- Look for the `config warning` line in `aegisSwarm_status`. Broken JSON falls back to defaults and says so there.
- Confirm the path: `~/.config/opencode/aegisSwarm.json`. For anything else, `AEGIS_SWARM_CONFIG`.

### Old batches showed "undefined"

The v1 record schema (`batchID` / `results`) differed from v2 (`id` / `tasks`). `normalizeBatch` now reads both. If you still see it, the plugin is stale: run `node scripts/install.mjs` and `/reload`.

### A worker returns empty output

The model may have made tool calls and finished without producing text. The engine treats that as a failure and retries it when the error is transient.

If it happens constantly the prompt is too vague: the worker cannot tell what to do. State the expected output explicitly ("create the file and confirm in one line").

### Changes vanished with worktrees on

Expected. `isolateWorktrees: true` gives each worker a separate working tree; changes do not flow back to the main tree automatically. The `task.diff` field lists what changed; merging is your step.

### A worktree cannot be created

`isolateWorktrees: true` only works in a directory that is a git checkout. In a non-repo directory the API returns "not a checkout of this project that supports worktrees". Turn worktree isolation off for that directory.

### Workers run on a model I did not pick

Any role left at `model: null` uses the location's **default** model. The plugin asks for it with `model.default()`, MCP with `GET /api/model/default`. The first element of `model.list()` is the alphabetical first model and is not the right answer; older versions used that path.

Writing the role's model explicitly is the most reliable fix:

```jsonc
"coder": { "agent": "build", "model": "commandcode/deepseek/deepseek-v4.1-flash" }
```

### Nothing works and there is no error

In order:

1. `aegisSwarm_doctor` - configuration, models, agents.
2. `opencode plugin list` - is the plugin loaded?
3. `/reload` - re-read configuration.
4. `npm run smoke` - test the MCP side separately.
5. `npm test` - is the core sound?

If the core tests pass the fault is in a transport; if they fail it is in the core. That split halves the debugging.
