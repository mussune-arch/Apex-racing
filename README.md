# APEX RACING

Tarayıcıda çalışan 3D yarış oyunu (Three.js + WebGL2 + Web Audio + WebRTC).

## Çalıştırma

ES modülleri kullandığı için küçük bir yerel sunucuyla açın:

```bash
cd apex-drift
python3 -m http.server 8080
# tarayıcıda: http://localhost:8080
```

İnternet bağlantısı gerekir (Three.js, fontlar ve PeerJS CDN'den yüklenir).

Çok oyunculu iki yolla çalışır:
- **claude.ai üzerinde yayınlanan sürümde**: sayfanın canlı "oda" kanalı kullanılır. Lobiyi kurduğunda,
  sayfayı açık tutan ve paylaştığın arkadaşların lobini "Açık Lobiler" listesinde görür, tek tıkla katılır.
- **Kendi sunucunda** (yukarıdaki komut veya GitHub Pages): WebRTC (PeerJS) ile 5 haneli oda kodu.

## Modlar

- **Kariyer**: 4 kademe, 32 etkinlik (yarış, drift, zamana karşı), altın/gümüş/bronz madalyalar, madalya puanıyla açılan kademeler, XP ve seviye bonusları.
- **Hızlı yarış**: Yapay zekâya karşı yarış (4 zorluk), drift (kombo çarpanlı), zamana karşı (hayalet araç), serbest sürüş.
- **Çok oyunculu**: açık lobi listesi, 5 haneli oda kodu, 8 oyuncuya kadar, sohbet, hazır sistemi, yarış veya drift battle.

## Pistler

Monaco Riviera (yatlarla dolu liman, yüzme havuzu, kumarhane meydanı, firkete, deniz kenarı tüneli, yamaçtaki şehir; özgün tasarım),
Tokyo Sakura (sakura ağaçları, düşen taçyaprakları, torii kapıları, pagoda, neon tabelalar), Liman Şehri (tünelli),
Orman Yarış Yolu (taş istinat duvarları, kırmızı-beyaz beton bloklar, sarı çift şerit, sisli orman), Drift Arenası, Kanyon Otoyolu, Neon Bulvarı, Alp Geçidi (kar).
Her biri gündüz / gün batımı / gece ve açık / yağmurlu (karda kar yağışı) oynanabilir.

## Araçlar

Cadillac CTS-V Race, Mercedes-Benz CLK DTM, BMW M3 GTR, Chevrolet Corvette C6.R, Audi R8C, Bugatti EB110 LM (gerçek 3D modeller, fabrika yarış kaplamaları).

## Sistemler

- **Sürüş modelleri**: Yarış (varsayılan — yüksek tutunma, stabilite kontrolü, hıza bağlı direksiyon), Simülasyon, Drift.
- **Fizik**: rijit gövde, tekerlek başına yay/amortisör, viraj demiri, birleşik kayma lastik modeli, debriyaj,
  şanzıman, LSD/kaynaklı diferansiyel, AWD dağılımı, turbo gecikmesi + blow-off, nitro, aerodinamik, slipstream,
  ABS / TCS / drift asistanı, görsel hasar ve ağır hasarda güç kaybı.
- **Garaj**: 13 parça kategorisi, 28 tuning ayarı, hazır kurulumlar (Drift / Grip / Yüksek Hız), dyno grafiği,
  boya tipi, kaplama (yarış şeritleri, numaralı yarış kaplaması, alevler, iki ton), jant/kaliper/neon/plaka.
- **Ses**: AudioWorklet ile ateşleme darbeli motor sentezi (silindir sayısı, düzensiz V8, egzoz rezonansı, gaz
  kesmede patlamalar), marş ve ilk çalışma devri, şanzıman uğultusu, türbo çırpınması, bordür tıkırtısı, süspansiyon
  darbesi, ıslak yol hışırtısı, katmanlı çarpışma sesleri (metal, plastik, cam), pist ortam sesleri (dalga + martı,
  kuşlar, şehir uğultusu, rüzgâr, yağmur + gök gürültüsü), tur / rekor / son tur / bitiş jingle'ları, seyirci ıslıkları,
  menü ses seti, rakiplerde 3D konumsal ses + Doppler, tünel yankısı, synthwave menü müziği.
- **Grafik**: prosedürel PBR dokular (renk + normal + pürüzlülük; asfaltta agrega, çatlak, katran dolgusu, yama,
  lastik izi, aşınmış boya), geniş ölçekli renk kırılımı ile tekrar gizleme, ıslak zemin ve su birikintileri,
  özel gökyüzü, gölgeler, bloom, hız bulanıklığı, güneş lens parlaması ve ışık huzmeleri, ekranda kayan yağmur damlaları.
  RTX modu: gerçek zamanlı düzlemsel yansımalar, GTAO, dinamik araç yansımaları. Tarayıcılar donanımsal ışın izleme
  sunmadığından bu efektler rasterizasyonla üretilir. Otomatik çözünürlük, dikiz aynası.
- **Efektler**: hıza hizalı kıvılcımlar, seken enkaz parçaları, egzoz ateş topu + ışık flaşı, nitro alevi izi,
  savrulan çim/çakıl, yağmur sıçramaları, lastik dumanı, fren izleri, bitişte konfeti ve gece havai fişek.
- **Animasyon**: rüzgârda sallanan ağaçlar/palmiyeler, dalgalanan bayraklar, zıplayan seyirciler, bitişte yörünge
  kamerası, kademeli menü girişleri, geri sayım halkası, sıra değişiminde HUD vurgusu, sayan kazanç ekranı.
- **Yapay zekâ**: rakipler pist bölüm bölüm viraj cesaretini öğrenir (temiz geçişte artar, hatada azalır, oyuncunun
  daha hızlı geçtiği virajları örnek alır) ve bu bilgi kayıtta saklanır; her pistte aynı sabit karakterle sürer,
  arkadan gelen oyuncuyu görüp geldiği çizgiyi kapatır, fren bölgesinde iç tarafı korur.
- **Akıllı sürüş çizgisi + otopilot**: oklar her karede aracın konumundan ve yönünden başlayıp ideal çizgiye bağlanır,
  öndeki araçların etrafından dolanır; renk fren mesafesine göre hesaplanır. `O` tuşu (mobilde AI butonu) otopilotu açar.
- **Diğer**: replay (TV/takip/helikopter kamerası), fotoğraf modu, 16 başarım, mobil dokunmatik kontroller, gamepad + titreşim.

## Kontroller

| Tuş | İşlev |
|---|---|
| W / ↑ | Gaz |
| S / ↓ | Fren / geri |
| A D / ← → | Direksiyon |
| Space | El freni |
| Shift / N | Nitro |
| E / Q | Vites (manuel) |
| C | Kamera (yakın, uzak, kaput, tampon, TV) |
| B | Arkaya bak |
| L | Farlar |
| O | Otopilot (direksiyon/frene sertçe basınca bırakır) |
| R | Piste geri dön |
| Esc | Duraklat (fotoğraf modu buradan) |

Replay: Space oynat/duraklat, ← → sar, 1/2/3 hız, C kamera, Tab araç değiştir, Esc çık.

Gamepad: RT gaz, LT fren, sol çubuk direksiyon, A el freni, X/B nitro, LB/RB vites, Y kamera.

İlerleme tarayıcının yerel depolamasında saklanır.

## Lisanslar

- Araç modelleri: 2004 Cadillac CTS-V race car, 2002 Mercedes-Benz CLK DTM, BMW M3 GTR GT2, 2010 Chevrolet Corvette C6.R,
  1999 Audi R8C, 1994 Bugatti EB110 LM — Dave Love (https://sketchfab.com/Tyler_Dave), CC BY 4.0
  (https://creativecommons.org/licenses/by/4.0/). Değişiklikler: dokular 1024 px WebP, meshopt sıkıştırma ve geometri
  sadeleştirme, tekerlekler dört köşeye ayrıştırıldı. Marka adları ve logolar sahiplerine aittir; bu proje markalarla bağlantılı değildir.
- Three.js (MIT), PeerJS (MIT).
