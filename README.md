<div align="center">

# aegisSwarm

**Paralel çok ajanlı orkestrasyon / Parallel multi-agent orchestration**

Sürüm / Version **0.1** · MIT · [GitHub](https://github.com/MrSpy00/aegisSwarm)

</div>

---

## <img src="assets/flag-tr.svg" alt="Türkçe" width="24" height="16" /> Türkçe

### Nedir

aegisSwarm bir görevi bağımsız alt görevlere böler, her birini kendi oturumunda ve kendi modeliyle eşzamanlı çalıştırır, sonuçları tek raporda toplar.

OpenCode V2 eklentisi olarak TUI, GUI ve CLI içinde çalışır. Aynı çekirdek bağımsız bir MCP sunucusu olarak da açılır, yani Claude Code, Cursor, Codex veya Gemini CLI gibi istemciler de aynı swarm'ı sürebilir.

```
/aegis   api katmanına rate limit ekle, testlerini yaz
```

Planner görevi dosya sahipliğine göre böler. İşçiler paralel koşar. Çakışan dosya talebi varsa hiçbir şey çalışmadan parti durur.

### Neden var

Tek bir ajan büyük bir görevi sırayla yapar. Birbirinden bağımsız üç iş varsa üçü aynı anda yapılabilir. aegisSwarm bunu OpenCode'un kendi oturum API'si üzerinden yapar: her işçi gerçek bir alt oturumdur, kendi ajanı ve kendi modeliyle çalışır. Sahte bir döngü değil, sizin oturumunuzun yanında açılan gerçek oturumlar.

### Kurulum

Depoyu klonlayın ve kurulum betiğini çalıştırın:

```powershell
git clone https://github.com/MrSpy00/aegisSwarm.git X:\path\to\aegisSwarm
cd X:\path\to\aegisSwarm
node scripts/install.mjs
```

Betik şunları yapar:

1. Eklentiyi `~/.config/opencode/plugins/aegisSwarm` altına bağlar (Windows'ta junction, diğer sistemlerde symlink, izin yoksa kopya).
2. `opencode.json` içindeki `plugins` dizisine `./plugins/aegisSwarm` ekler.
3. `aegisSwarm.json` yoksa örnek yapılandırmadan oluşturur.
4. Sonunda beş kontrol çalıştırır ve sonucu yazar.

İkinci çalıştırma hiçbir şeyi değiştirmez. Her yazma öncesi zaman damgalı yedek alır (`*.bak-aegisswarm-*`).

`npm run setup` aynı işi yapar.

MCP sunucusunu da kaydetmek için:

```powershell
node scripts/install.mjs --mcp
```

Elle kayıt:

```powershell
opencode mcp add aegisSwarm --global -- node "X:\path\to\aegisSwarm\src\mcp\server.js"
```

Skill'i tüm istemcilere kurmak için:

```powershell
node scripts/install-skill.mjs
```

Bu betik kanonik kopyayı `~/.agents/skills/aegis-swarm` altına koyar ve makinede kurulu her istemciye bağlar. Kurulu olmayan istemciye dokunmaz. İkinci çalıştırma sıfır değişiklik yapar.

Kurulumdan sonra yeniden başlatma gerekmez; OpenCode yapılandırmayı kendisi yeniler. Emin olmak için `/reload`.

### Kullanım

#### Slash komut

```
/aegis <görev>
```

Görev planner'a gider, plan işçilere dağıtılır, rapor sohbete düşer.

Çalışma sırasında plan, her işçinin başlangıcı/bitişi, yeniden denemeler ve 45 saniyelik nabız sohbete `synthetic` mesaj olarak düşer; bunlar bir model turu açmaz. `/swarm` aynı komutun kısaltmasıdır. `aegisSwarm_run` tool çağrısı canlı ilerlemeyi tool metadata'sında gösterir; çağrıyı durdurmak partiyi iptal eder.

#### Araçlar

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
  "roles": ["coder", "reviewer"],       // opsiyonel: rol filtresi
  "directory": "X:/proje"               // opsiyonel: çalışma dizini
}
```

Plan verildiğinde planner çağrılmaz. Alt görevler doğrudan koşar. Tekrar eden işlerde bu hem token tasarrufu sağlar hem planı sizin kontrol etmenizi sağlar.

#### MCP

MCP sunucusu altı araç sunar: `aegisSwarm_run`, `aegisSwarm_status`, `aegisSwarm_batches`, `aegisSwarm_batch`, `aegisSwarm_cancel`, `aegisSwarm_doctor`.

```powershell
node src/mcp/server.js          # stdio üzerinden JSON-RPC
node scripts/smoke.mjs          # bağlantı ve araç listesi kontrolü
```

Sunucu yerel OpenCode servisini `~/.local/state/opencode/service.json` dosyasından bulur ve HTTP basic auth ile konuşur. Farklı bir dosya için `AEGIS_SWARM_SERVICE`.

### Nasıl çalışır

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

1. **Planlama.** Planner rolü stateless üretim ucunu kullanır: oturum açmaz, araç yüklemez. Bir plan için on binlerce token'lık araç öneki ödemek anlamsız.
2. **Doğrulama.** Plan JSON'u ayrıştırılır, roller denetlenir, dosya sahipliği çakışması aranır. Çakışma varsa parti `blocked` olur ve hiçbir işçi çalışmaz.
3. **Çalıştırma.** Her alt görev kendi oturumunda koşar. Eşzamanlılık global ve sağlayıcı bazında sınırlanır. Her işçinin kendi zaman aşımı ve geri çekilmeli yeniden denemesi vardır.
4. **Raporlama.** Sonuçlar tek markdown raporunda birleşir. İşçi çıktısı veri olarak aktarılır, yeniden yorumlanmaz.

Hiçbir şey siz çağırmadan çalışmaz. Eklenti yüklenirken yalnızca araçları kaydeder.

### Yapılandırma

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

Yapılandırma dosyası bozuksa varsayılanlara düşer ve `aegisSwarm_status` uyarıyı gösterir. Yükleme sırasında asla patlamaz.

Tüm anahtarlar, sınırlar ve örnekler için [docs/configuration.md](docs/configuration.md).

### Eşzamanlılık ve hata davranışı

- **Global sınır** her zaman uygulanır. Sağlayıcı sınırına takılan bir iş kuyruğun başını tıkamaz; arkasındaki işler koşmaya devam eder.
- **Yeniden deneme** yalnızca geçici hatalarda olur: zaman aşımı, ağ hatası, 429, 5xx. Kimlik doğrulama, kota ve "model planda yok" hataları kalıcı sayılır ve tekrar denenmez.
- **Zaman aşımı** işçi başına ayrıdır ve iptal sinyaliyle birlikte çalışır.
- **İptal** koşan oturumları keser ve kuyruğu boşaltır. İptal edilen işçiler `cancelled` işaretlenir, `failed` değil: iş yapılmadı, yapılmaya çalışılıp başarısız olmadı. Hiçbir işçi bitmediyse parti de `cancelled` olur. Bir kısmı bittiyse `partial`.
- **Tek işçi hatası** partiyi çökertmez; o görev `failed` işaretlenir, diğerleri devam eder.

Parti durumları: `succeeded` (hepsi bitti), `partial` (bir kısmı bitti), `failed` (hiçbiri bitmedi), `cancelled` (iptal edildi), `blocked` (dosya çakışması, hiç koşmadı).

### Dosya sahipliği

Paralel yazmanın tek gerçek riski iki işçinin aynı dosyaya dokunması. Planner her alt görevden `files` dizisi ister. İki alt görev aynı dosyayı ya da iç içe yolları (`src/` ve `src/app.js`) talep ederse parti `blocked` olur ve hiçbir şey yazılmaz.

Kapatmak için `enforceFileOwnership: false`. Çakışmayı görmezden gelmek yerine `isolateWorktrees: true` ile her işçiye kendi worktree'sini vermek genelde daha doğru.

### Testler

```powershell
npm test                              # 82 birim testi, canlı servise dokunmaz
npm run smoke                         # MCP bağlantısı ve 6 araç (token harcamaz)
node scripts/live-test.mjs <dizin>    # gerçek swarm: 2 dosya, sonra içerikleri doğrular
node scripts/live-test2.mjs planner <dizin>       # planner yolu
node scripts/live-test2.mjs concurrency <dizin>   # 4 işçi / sınır 3, kuyruk
node scripts/live-test2.mjs conflict <dizin>      # çakışan dosya, bloklanmalı
node scripts/live-test3.mjs <dizin>               # iptal, sonra yeni parti
```

Üç grup test var:

| Grup | Ne yapar | Token |
|---|---|---|
| `npm test` | 82 birim testi. Planlama, ayrıştırma, dosya sahipliği, eşzamanlılık, zaman aşımı, iptal, kalıcılık, yapılandırma, rapor. Sahte driver. | 0 |
| `npm run smoke` | Sunucu açılıyor mu, 6 araç listeleniyor mu, servise bağlanıyor mu. Sadece okuma. | 0 |
| `live-test*.mjs` | Gerçek modelle gerçek swarm. Her betik sonunda dosyaları okuyup içeriği doğrular; yeşil rapor sessiz hatayı gizleyemez. | var |

Canlı betikler gerçek bir dizin ister ve o dizine iki dosya yazar:

```powershell
$t = "$env:TEMP\aegis-live"; New-Item -ItemType Directory -Force $t | Out-Null
node scripts/live-test.mjs $t
```

Birim testleri sahte bir driver kullanır: iptal, zaman aşımı, yeniden deneme ve kalıcılık deterministik olarak doğrulanır, token harcanmaz.

### Sınırlar

Bilinen ve kabul edilmiş sınırlar:

- **Worktree izolasyonu varsayılan kapalı.** Açıkken işçiler kendi worktree'lerinde çalışır ama değişiklikleri otomatik birleştirilmez; birleştirme sizin işiniz. Worktree yalnızca git deposu olan bir dizinde açılabilir.
- **Planner bir LLM.** Kötü bir plan manuel `plan` parametresiyle ezilebilir. Plan ayrıştırılamazsa tek görevlik yedeğe düşer, sessizce yanlış plan uygulamaz.
- **Kuyruk derinliği sınırsız.** Çok büyük bir parti bellekte birikir; `maxTasks` bunu pratikte sınırlar.
- **Sadece tek makine.** Dağıtık çalışma yok; tüm işçiler aynı OpenCode servisinde koşar.
- **TUI'de canlı panel yok.** Durum `aegisSwarm_status` ile sorgulanır.

### Hazır kurulum prompt'u

Aşağıdaki metni olduğu gibi bir yapay zeka ajanına verin. Ajan projeyi kurar, doğrular ve çalışır hale getirir.

```text
Aşağıdaki projeyi kur ve çalıştığını kanıtla. Adımları atlama, her adımın çıktısını göster.

PROJE: aegisSwarm - OpenCode için paralel çok ajanlı orkestrasyon.
Depo: https://github.com/MrSpy00/aegisSwarm

1) Depoyu klonla: X:\path\to\aegisSwarm (kendi uygun dizinine)
2) Node sürümünü kontrol et: node -v  (20.11 veya üstü gerekli)
3) npm test çalıştır. Beklenen: 82 test, 82 geçti, 0 başarısız.
   Geçmezse kuruluma devam etme; çıktıyı bana göster.
4) node scripts/install.mjs çalıştır. Sonunda beş "ok" satırı görmelisin:
   plugin, config, swarm config, core, mcp
5) node scripts/install-skill.mjs çalıştır. Sonunda her istemci için
   "ok" satırı ve "canonical" satırı görmelisin.
6) npm run smoke çalıştır. initialize, 6 araç ve doctor çıktısı gelmeli.
7) Eklentinin yüklendiğini doğrula: opencode plugin list | grep aegisSwarm
8) /aegis komutunun kayıtlı olduğunu doğrula.
9) aegisSwarm_doctor aracını çağır. Tüm satırlar "ok" olmalı.
10) Gerçek bir test: geçici bir dizin oluştur ve iki dosya yazdıran bir
    swarm çalıştır (plan parametresini kullan, planner'ı atla):
      alpha.txt içeriği ALPHA, beta.txt içeriği BETA
    İki dosyanın da doğru içerikle oluştuğunu kendin oku ve göster.

KURALLAR:
- Hiçbir adımı atlama. Hata alırsan dur, tam hata metnini ve çözümünü göster.
- Yapılandırma dosyasını (aegisSwarm.json) silme veya üzerine yazma.
- Çalışan başka eklenti/MCP varsa devre dışı bırakma.
- Sadece kendi modelinle test et; başka sağlayıcıya geçme.
- Sonunda kısa bir rapor ver: hangi adım geçti, hangi dosya nereye kuruldu,
  varsa kalan risk.
```

Sorun çıkarsa [skills/aegis-swarm/references/troubleshooting.md](skills/aegis-swarm/references/troubleshooting.md).

### Katkı

[CONTRIBUTING.md](CONTRIBUTING.md). Dört tasarım kısıtı var; bir katkı bunlardan birini bozuyorsa reddedilir.

### Lisans

MIT. Ayrıntılar [LICENSE](LICENSE).

---

## <img src="assets/flag-en.svg" alt="English" width="24" height="16" /> English

### What it is

aegisSwarm splits one task into independent subtasks, runs each in its own session with its own model, and returns a single report.

It runs as an OpenCode V2 plugin inside the TUI, GUI and CLI. The same core also opens as a standalone MCP server, so clients like Claude Code, Cursor, Codex or Gemini CLI can drive the same swarm.

```
/aegis   add rate limiting to the api layer, write its tests
```

The planner splits the task by file ownership. Workers run in parallel. If two subtasks claim the same file, the batch stops before anything is written.

### Why it exists

A single agent does a large task sequentially. If three jobs are independent, all three can happen at once. aegisSwarm does this through OpenCode's own session API: every worker is a real child session with its own agent and model. Not a simulated loop, but real sessions opened next to yours.

### Install

Clone the repo and run the installer:

```powershell
git clone https://github.com/MrSpy00/aegisSwarm.git X:\path\to\aegisSwarm
cd X:\path\to\aegisSwarm
node scripts/install.mjs
```

The script:

1. Links the plugin into `~/.config/opencode/plugins/aegisSwarm` (a junction on Windows, a symlink elsewhere, a copy when neither is permitted).
2. Adds `./plugins/aegisSwarm` to the `plugins` array in `opencode.json`.
3. Creates `aegisSwarm.json` from the example config when it does not exist yet.
4. Runs five checks and prints the result.

A second run changes nothing. Every write is preceded by a timestamped backup (`*.bak-aegisswarm-*`).

`npm run setup` does the same thing.

To register the MCP server as well:

```powershell
node scripts/install.mjs --mcp
```

Manual registration:

```powershell
opencode mcp add aegisSwarm --global -- node "X:\path\to\aegisSwarm\src\mcp\server.js"
```

To install the skill into every client:

```powershell
node scripts/install-skill.mjs
```

This puts the canonical copy in `~/.agents/skills/aegis-swarm` and links it into every client installed on the machine. It never touches a client that is not there. A second run makes zero changes.

No restart is needed after install; OpenCode reloads its configuration itself. `/reload` if you want to be certain.

### Usage

#### Slash command

```
/aegis <task>
```

The task goes to the planner, the plan is spread across workers, the report lands in the chat.

While it runs, the plan, each worker's start/finish, retries and a 45-second heartbeat land in the chat as `synthetic` messages; they do not start a model turn. `/swarm` is an alias for the same command. The `aegisSwarm_run` tool shows live progress in the tool-call metadata, and stopping the call cancels the batch.

#### Tools

| Tool | What it does |
|---|---|
| `aegisSwarm_run` | Plans the task and runs it in parallel. Pass `plan` to skip the planner. |
| `aegisSwarm_status` | Configuration, live concurrency, running workers, recent batches. |
| `aegisSwarm_cancel` | Interrupts running workers and drains the queue. |
| `aegisSwarm_doctor` | Checks models, agents and configuration health. |

`aegisSwarm_run` arguments:

```jsonc
{
  "task": "what to do",                // required
  "plan": [                            // optional: skip the planner
    { "role": "coder", "title": "api", "prompt": "...", "files": ["src/api.ts"] }
  ],
  "roles": ["coder", "reviewer"],      // optional: role filter
  "directory": "X:/project"            // optional: working directory
}
```

With a caller-supplied plan the planner is never called. Subtasks run directly. For repeated work this saves tokens and keeps the plan under your control.

#### MCP

The MCP server exposes six tools: `aegisSwarm_run`, `aegisSwarm_status`, `aegisSwarm_batches`, `aegisSwarm_batch`, `aegisSwarm_cancel`, `aegisSwarm_doctor`.

```powershell
node src/mcp/server.js          # JSON-RPC over stdio
node scripts/smoke.mjs          # connection and tool list check
```

The server finds the local OpenCode service through `~/.local/state/opencode/service.json` and talks to it with HTTP basic auth. Point `AEGIS_SWARM_SERVICE` elsewhere to override.

### How it works

```
                ┌──────────────┐
   task   ─────▶│  planner     │  stateless, tool-free generation
                └──────┬───────┘
                       │  JSON plan (role, files, prompt)
                ┌──────▼───────┐
                │  validation  │  file ownership conflict?
                └──────┬───────┘
                       │  clean
        ┌──────────────┼──────────────┐
        ▼              ▼              ▼
   ┌─────────┐   ┌─────────┐   ┌─────────┐
   │ worker  │   │ worker  │   │ worker  │   each its own session,
   │ coder   │   │ reviewer│   │ tester  │   agent and model
   └────┬────┘   └────┬────┘   └────┬────┘
        └──────────────┼──────────────┘
                       ▼
                 single report
```

1. **Planning.** The planner role uses the stateless generation endpoint: no session, no tools. Paying a tool prefix of tens of thousands of tokens for a JSON array is a waste.
2. **Validation.** The plan JSON is parsed, roles are checked, file ownership overlaps are looked for. On a conflict the batch becomes `blocked` and no worker runs.
3. **Execution.** Each subtask runs in its own session. Concurrency is capped globally and per provider. Every worker has its own timeout and backoff retry.
4. **Reporting.** Results merge into one markdown report. Worker output is passed through as data, never reinterpreted.

Nothing runs until you call it. On load the plugin only registers its tools.

### Configuration

`~/.config/opencode/aegisSwarm.json`. Re-read on every call, so edits apply without a restart.

```jsonc
{
  "enabled": true,
  "maxConcurrency": 3,          // ceiling on concurrently running workers
  "timeoutMs": 900000,          // per-worker wall clock limit
  "maxRetries": 1,              // extra attempts after the first failure
  "retryDelayMs": 2000,         // backoff base, doubles each attempt
  "isolateWorktrees": false,    // give every worker its own git worktree
  "maxTasks": 8,                // ceiling on subtasks per batch
  "keepBatches": 25,            // stored batch records
  "enforceFileOwnership": true, // stop on overlapping file claims
  "providerConcurrency": {
    "commandcode": 3            // extra per-provider ceiling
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

`model: null` uses the session's default model. A role may also set `timeoutMs`, `maxRetries`, `retryDelayMs` and `isolateWorktree`; the role value overrides the top-level one.

A malformed config falls back to defaults and `aegisSwarm_status` reports the warning. It never throws during load.

Every key, bound and example lives in [docs/configuration.md](docs/configuration.md).

### Concurrency and failure behaviour

- **The global cap** always applies. A job blocked by a provider cap never stalls the head of the queue; jobs behind it keep running.
- **Retries** happen only for transient errors: timeout, network failure, 429, 5xx. Auth, quota and "model not in plan" failures are permanent and are not retried.
- **Timeouts** are per worker and honour the cancellation signal.
- **Cancel** interrupts running sessions and drains the queue. Interrupted workers are marked `cancelled`, not `failed`: the work was not done, it was not attempted and broken. With every worker cancelled the batch is `cancelled` too; with some finished it is `partial`.
- **One worker failing** does not sink the batch; that task is marked `failed` and the rest continue.

Batch states: `succeeded` (all finished), `partial` (some finished), `failed` (none finished), `cancelled` (interrupted), `blocked` (file conflict, nothing ran).

### File ownership

The only real risk in parallel writing is two workers touching the same file. The planner asks every subtask for a `files` array. When two subtasks claim the same path, or nested paths (`src/` and `src/app.js`), the batch becomes `blocked` and nothing is written.

Turn it off with `enforceFileOwnership: false`. Rather than ignoring the conflict, `isolateWorktrees: true` and giving every worker its own worktree is usually the better answer.

### Tests

```powershell
npm test                              # 82 unit tests, no live service
npm run smoke                         # MCP connection and 6 tools, spends nothing
node scripts/live-test.mjs <dir>      # real swarm: 2 files, then reads them back
node scripts/live-test2.mjs planner <dir>       # planner path
node scripts/live-test2.mjs concurrency <dir>   # 4 workers at cap 3, the queue
node scripts/live-test2.mjs conflict <dir>      # overlapping file, must block
node scripts/live-test3.mjs <dir>               # cancel, then a fresh batch
```

Three groups of tests:

| Group | What it does | Tokens |
|---|---|---|
| `npm test` | 82 unit tests. Planning, parsing, file ownership, concurrency, timeouts, cancellation, persistence, configuration, reporting. Fake driver. | 0 |
| `npm run smoke` | Does the server start, list 6 tools and reach the service. Read-only. | 0 |
| `live-test*.mjs` | A real swarm against a real model. Every script reads the files back and checks their content, so a green report cannot hide a silent failure. | yes |

The live scripts need a real directory and write two files into it:

```powershell
$t = "$env:TEMP\aegis-live"; New-Item -ItemType Directory -Force $t | Out-Null
node scripts/live-test.mjs $t
```

The unit tests use a fake driver: cancellation, timeouts, retries and persistence are asserted deterministically and spend no tokens.

### Limits

Known and accepted limits:

- **Worktree isolation is off by default.** When on, workers run in their own worktrees but their changes are not merged automatically; merging is your job. A worktree can only be created for a directory that is a git checkout.
- **The planner is an LLM.** A bad plan can be overridden with the `plan` argument. When the plan cannot be parsed the engine falls back to a single task instead of applying something wrong quietly.
- **Queue depth is unbounded.** A very large batch accumulates in memory; `maxTasks` bounds it in practice.
- **Single machine only.** No distributed execution; every worker lives in the same OpenCode service.
- **No live TUI panel.** Poll state with `aegisSwarm_status`.

### Ready-to-use install prompt

Paste the text below into an AI agent as-is. It installs the project, verifies it, and proves it runs.

```text
Install the project below and prove it works. Do not skip steps; show the
output of each one.

PROJECT: aegisSwarm - parallel multi-agent orchestration for OpenCode.
Repo: https://github.com/MrSpy00/aegisSwarm

1) Clone to a suitable directory of your choice.
2) Check Node: node -v  (20.11 or newer is required)
3) Run npm test. Expected: 82 tests, 82 passed, 0 failed.
   If it fails, stop and show me the output.
4) Run node scripts/install.mjs. You should end with five "ok" lines:
   plugin, config, swarm config, core, mcp
5) Run node scripts/install-skill.mjs. You should end with an "ok" line per
   client plus "canonical".
6) Run npm run smoke. Expect initialize, 6 tools and doctor output.
7) Confirm the plugin is loaded: opencode plugin list | grep aegisSwarm
8) Confirm the /aegis command is registered.
9) Call the aegisSwarm_doctor tool. Every line must say "ok".
10) Real test: create a temporary directory and run a swarm that writes two
    files (use the plan argument to skip the planner):
      alpha.txt containing ALPHA, beta.txt containing BETA
    Read both files back yourself and show their contents.

RULES:
- Skip nothing. On error, stop and show the full error and the fix.
- Never delete or overwrite aegisSwarm.json.
- Never disable an existing plugin or MCP server.
- Test only with your own model; do not switch provider.
- Finish with a short report: which steps passed, where files were installed,
  and any remaining risk.
```

If something goes wrong: [skills/aegis-swarm/references/troubleshooting.md](skills/aegis-swarm/references/troubleshooting.md).

### Contributing

[CONTRIBUTING.md](CONTRIBUTING.md). Four design constraints are non-negotiable; a contribution that breaks one is rejected.

### License

MIT. See [LICENSE](LICENSE).
