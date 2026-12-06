# Katkı

Bu proje küçük ve tek amaçlı. Katkı kabul edilir, ama önce şu üç soruyu yanıtlayın: hangi sorunu çözüyor, neden mevcut kod yapamıyor, ve daha küçük bir değişiklik yeterli mi.

## Tasarım kısıtları

Bu dört kural tartışmaya açık değil. Bir katkı bunlardan birini bozuyorsa reddedilir.

1. **Çekirdek taşımadan bağımsız kalır.** `src/core/` hiçbir transport, servis veya istemci bilmez. Plugin ve MCP aynı motoru kullanır.
2. **Hiçbir şey siz çağırmadan çalışmaz.** Eklenti yüklenirken yalnızca araç kaydeder.
3. **Planner oturum açmaz.** Planlama stateless üretim uç noktasını kullanır. Bir oturum, araç öneki için on binlerce token harcar ve buna değmez.
4. **Yapılandırma asla patlamaz.** Bozuk dosya varsayılanlara düşer ve durumu raporlar.

## Değişiklik yaparken

- **Testleri çalıştırın.** `npm test` 41 testi geçmeli. Yeni davranış ekliyorsanız testini de ekleyin; sahte driver kullanın, canlı servise dokunmayın.
- **İki taşımayı eşit tutun.** Motorda yapılan bir değişiklik iki taşıma için de geçerlidir. Yeni bir araç ekliyorsanız ikisine de ekleyin.
- **Hata yollarını atlamayın.** Bir işçi hatası partiyi çökertmemeli. Bir ağ hatası yeniden denenmeli, bir kimlik hatası denenmemeli.
- **Yorum yalnızca "neden"i yazsın.** Kod "ne" yaptığını zaten gösterir.

## Yeni bir ajan rolü eklemek

Kod değişikliği gerekmez. `aegisSwarm.json` içindeki `roles` altına ekleyin:

```jsonc
"researcher": { "agent": "general", "model": null }
```

Motor rol listesini çalışma anında yapılandırmadan okur.

## Yeni bir taşıma eklemek

`driver` sözleşmesini uygulayın (`skills/aegis-swarm/references/architecture.md`) ve `createEngine`'e verin. Çekirdeğe dokunmayın. Sözleşme dokuz metottan oluşur ve hepsi zorunludur.

## Commit mesajı

Ne ve neden değişti. Bir satırda sığmıyorsa gövdeye yazın.

```
fix: planner falls back to a single task instead of blocking

A malformed plan used to leave the batch with zero tasks and no report.
It now degrades to one task and says so in the report.
```

## Hata raporu

Şunları ekleyin:

- `aegisSwarm_doctor` çıktısı (sırları ayıklayarak).
- OpenCode sürümü.
- Beklenen ve gerçek davranış.
- Mümkünse tekrarlama adımları.

Çekirdek testleri geçiyor mu (`npm test`)? Bu tek cevap, sorunun çekirdekte mi taşımada mı olduğunu yarıya indirir.
