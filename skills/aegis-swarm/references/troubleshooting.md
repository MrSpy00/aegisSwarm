# Sorun giderme

Belirtiye göre arayın. Her giriş gerçek bir hata modu ve onun nedeni.

## "aegisSwarm error: OpenCode service not found"

MCP sunucusu yerel servisi bulamıyor.

1. OpenCode'un bir kez çalışmış olması gerekir; servis kaydı ilk açılışta yazılır.
2. Kayıt dosyasının yolunu kontrol edin: `~/.local/state/opencode/service.json` (Windows'ta `%USERPROFILE%\.local\state\opencode\service.json`).
3. Farklı bir konumdaysa `AEGIS_SWARM_SERVICE` ortam değişkenine tam yolu verin.

## "session create returned no id"

Servis cevap verdi ama beklenen alan yok. Genellikle sürüm uyuşmazlığı. `aegisSwarm_doctor` servis sürümünü yazar; eklentinin hedeflediği API ile karşılaştırın.

## Her işçi "403 MODEL_NOT_IN_PLAN" ile düşüyor

Seçili model sağlayıcı planında yok. Bu kalıcı bir hatadır, tekrar denenmez (doğru davranış).

`aegisSwarm_doctor` çıktısında `role:*` satırlarına bakın. `FAIL` görünen rolün modeli gerçekten kullanılabilir değil. `aegisSwarm.json` içinde o rolü çalışan bir modele çevirin veya `null` bırakıp oturumun varsayılanını kullanın.

## "BLOCKED: file ownership overlaps"

Planner iki alt göreve aynı dosyayı verdi. Bu bir hata değil, koruma.

Üç çözüm:

1. **Planı kendiniz verin** — dosya sınırlarını siz bilirsiniz.
2. **`enforceFileOwnership: false`** — riski kabul edip devam edin.
3. **`isolateWorktrees: true`** — her işçi kendi worktree'sinde; birleştirme size kalır.

## İşçiler yanlış dizine yazıyor

Prompt göreli yol içeriyorsa işçi onu kendi çalışma dizinine göre çözer. İki çözüm:

- Prompt'ta **tam yol** verin.
- `aegisSwarm_run` çağrısında `directory` parametresini ayarlayın (MCP) veya eklentide oturumun dizinini kullanın.

## Planner çok yavaş veya saçmalıyor

Planner bir LLM'dir. Üç şey yardımcı olur:

- **`plan` verin.** Planner hiç çağrılmaz. Tekrar eden işlerde en büyük kazanç bu.
- **`roles` daraltın.** Tek rol kalırsa planner tamamen atlanır.
- **`maxTasks` düşürün.** Daha az, daha büyük alt görev genelde daha iyi plan demek.

Planner cevabı ayrıştırılamazsa motor tek görevlik yedeğe düşer. Raporda `plan: fallback` görürsünüz — bu, planner'ın işe yaramadığı anlamına gelir, sessiz bir hata değil.

## 429 / rate limit fırtınası

`maxConcurrency` ve `providerConcurrency` toplamı sağlayıcının toleransını aşıyor. Global sınırı 2-3'e, sağlayıcı sınırını aynı değere çekin.

Not: 429 yeniden denenebilir sayılır, yani sınır çok yüksekse motor hatayı tekrar tekrar dener ve durumu kötüleştirir. Sınırı düşürmek tek gerçek çözüm.

## Parti takılı kaldı

`aegisSwarm_status` ile koşan işçilere bakın. Uzun süredir aynı işçi duruyorsa:

1. `aegisSwarm_cancel` ile kesin.
2. `timeoutMs` değerinin iş için yeterli olduğundan emin olun. Varsayılan 15 dakika; büyük refactor'lar için artırın.

İptal, koşan oturumları keser ve kuyruğu boşaltır. Yarım kalan dosya değişiklikleri kalabilir; bunları sizin temizlemeniz gerekir.

## Yapılandırma değişikliği etkisiz

Dosya her çağrıda yeniden okunur, yani kaydetmeniz yeterli. Yine de etkisizse:

- `aegisSwarm_status` çıktısındaki `config warning` satırına bakın. JSON bozuksa motor varsayılanlara düşer ve bunu orada söyler.
- Yolun doğru olduğundan emin olun: `~/.config/opencode/aegisSwarm.json`. Farklı bir yol için `AEGIS_SWARM_CONFIG` kullanın.

## Eski partiler "undefined" görünüyordu

v1 kayıt şeması (`batchID` / `results`) ile v2 (`id` / `tasks`) farklıydı. `normalizeBatch` artık ikisini de okur. Görürseniz eklenti güncellenmemiş demektir; `scripts/install.mjs` çalıştırıp `/reload` yapın.

## İşçi boş çıktı döndürüyor

Model araç çağrısı yapıp metin üretmeden bitmiş olabilir. Bu durumda motor bunu başarısız sayar ve yeniden dener (geçici hataysa).

Sürekli oluyorsa prompt çok belirsizdir: işçi ne yapacağını bilemiyor. Prompt'a beklenen çıktıyı açıkça yazın ("dosyayı oluştur ve tek satırda onayla").

## Worktree açıkken değişiklikler kayboldu

Bu beklenen davranış. `isolateWorktrees: true` her işçiye ayrı çalışma ağacı verir; değişiklikler ana ağaca otomatik geçmez. `task.diff` alanı hangi dosyaların değiştiğini gösterir; birleştirme sizin adımınız.

## Hiçbir şey çalışmıyor, hata da yok

Sırayla:

1. `aegisSwarm_doctor` — yapılandırma, model, ajan.
2. `opencode plugin list` — eklenti yüklü mü.
3. `/reload` — yapılandırmayı yeniden oku.
4. `node scripts/smoke.mjs` — MCP tarafını ayrı test et.
5. `npm test` — çekirdek sağlam mı.

Çekirdek testleri geçiyorsa sorun transport'tadır; geçmiyorsa çekirdektedir. Bu ayrım hata ayıklamayı yarıya indirir.
