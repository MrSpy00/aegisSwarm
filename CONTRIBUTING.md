# Katkı / Contributing

## <img src="../assets/flag-tr.svg" alt="Türkçe" width="24" height="16" /> Türkçe

Bu proje küçük ve tek amaçlı. Katkı kabul edilir, ama önce şu üç soruyu yanıtlayın: hangi sorunu çözüyor, neden mevcut kod yapamıyor, ve daha küçük bir değişiklik yeterli mi.

### Tasarım kısıtları

Bu dört kural tartışmaya açık değil. Bir katkı bunlardan birini bozuyorsa reddedilir.

1. **Çekirdek taşımadan bağımsız kalır.** `src/core/` hiçbir transport, servis veya istemci bilmez. Plugin ve MCP aynı motoru kullanır.
2. **Hiçbir şey siz çağırmadan çalışmaz.** Eklenti yüklenirken yalnızca araç kaydeder.
3. **Planner oturum açmaz.** Planlama stateless üretim ucunu kullanır. Bir oturum, araç öneki için on binlerce token harcar ve buna değmez.
4. **Yapılandırma asla patlamaz.** Bozuk dosya varsayılanlara düşer ve durumu raporlar.

### Değişiklik yaparken

- **Testleri çalıştırın.** `npm test` 41 testi geçmeli. Yeni davranış ekliyorsanız testini de ekleyin; sahte driver kullanın, canlı servise dokunmayın.
- **İki taşımayı eşit tutun.** Motorda yapılan bir değişiklik iki taşıma için de geçerlidir. Yeni bir araç ekliyorsanız ikisine de ekleyin.
- **Hata yollarını atlamayın.** Bir işçi hatası partiyi çökertmemeli. Bir ağ hatası yeniden denenmeli, bir kimlik hatası denenmemeli.
- **Yorum yalnızca "neden"i yazsın.** Kod "ne" yaptığını zaten gösterir.

### Yeni bir ajan rolü eklemek

Kod değişikliği gerekmez. `aegisSwarm.json` içindeki `roles` altına ekleyin:

```jsonc
"researcher": { "agent": "general", "model": null }
```

Motor rol listesini çalışma anında yapılandırmadan okur.

### Yeni bir taşıma eklemek

`driver` sözleşmesini uygulayın ([skills/aegis-swarm/references/architecture.md](../skills/aegis-swarm/references/architecture.md)) ve `createEngine`'e verin. Çekirdeğe dokunmayın. Sözleşme on metottan oluşur ve hepsi zorunludur.

### Commit mesajı

Ne ve neden değişti. Bir satırda sığmıyorsa gövdeye yazın.

```
fix: planner falls back to a single task instead of blocking

A malformed plan used to leave the batch with zero tasks and no report.
It now degrades to one task and says so in the report.
```

### Hata raporu

Şunları ekleyin:

- `aegisSwarm_doctor` çıktısı (sırları ayıklayarak).
- OpenCode sürümü.
- Beklenen ve gerçek davranış.
- Mümkünse tekrarlama adımları.

Çekirdek testleri geçiyor mu (`npm test`)? Bu tek cevap, sorunun çekirdekte mi taşımada mı olduğunu yarıya indirir.

---

## <img src="../assets/flag-en.svg" alt="English" width="24" height="16" /> English

This project is small and single-purpose. Contributions are welcome, but answer three questions first: which problem does it solve, why can't the current code do it, and is a smaller change enough.

### Design constraints

These four rules are not up for debate. A contribution that breaks one is rejected.

1. **The core stays transport-agnostic.** `src/core/` knows nothing about a transport, service or client. The plugin and the MCP server use the same engine.
2. **Nothing runs until it is called.** On load the plugin only registers its tools.
3. **The planner never opens a session.** Planning uses the stateless generation endpoint. A session spends tens of thousands of tokens on the tool prefix, and that is not worth it.
4. **Configuration never throws.** A malformed file falls back to defaults and reports the problem.

### While you change code

- **Run the tests.** `npm test` must pass all 41. Adding behaviour means adding its test; use the fake driver and never touch a live service.
- **Keep both transports equal.** A change in the engine applies to both. A new tool goes into both.
- **Do not skip error paths.** One worker failing must not sink the batch. A network error retries, an auth error does not.
- **Comments explain "why" only.** The code already says what it does.

### Adding an agent role

No code change needed. Add it under `roles` in `aegisSwarm.json`:

```jsonc
"researcher": { "agent": "general", "model": null }
```

The engine reads the role list from configuration at runtime.

### Adding a transport

Implement the `driver` contract ([skills/aegis-swarm/references/architecture.md](../skills/aegis-swarm/references/architecture.md)) and hand it to `createEngine`. Do not touch the core. The contract has ten methods and all are required.

### Commit messages

What changed and why. If it does not fit on one line, use the body.

```
fix: planner falls back to a single task instead of blocking

A malformed plan used to leave the batch with zero tasks and no report.
It now degrades to one task and says so in the report.
```

### Bug reports

Include:

- `aegisSwarm_doctor` output (with secrets redacted).
- The OpenCode version.
- Expected and actual behaviour.
- Reproduction steps when you have them.

Do the core tests pass (`npm test`)? That single answer halves the search: the fault is either in the core or in a transport.
