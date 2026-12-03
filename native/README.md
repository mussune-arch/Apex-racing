# APEX motoru + Apex Racing (yerel sürüm)

Rust ile yazılmış, yalnızca Apex Racing için tasarlanmış oyun motoru.

```
engine/   apex_engine — pencere (winit), wgpu PBR çizim (gölge, gökyüzü, sis, MSAA, bloom, ACES),
          2B arayüz + Inter yazı tipi, klavye girdisi, .apxcar araç yükleyici, penceresiz test modu
game/     apex_racing — veriler, pist üretimi, birebir fizik portu (js/physics.js), araç görseli,
          kamera, gösterge (HUD), tur sayımı
tools/cook  GLB → .apxcar dönüştürücü (Node)
```

## Derleme

```
# araç modellerini pişir (bir kez; assets/cars/*.apxcar depoda tutulmaz)
cd tools/cook && npm i && for m in ctsv clk m3gtr corvette r8c eb110; do node cook.mjs ../../../models/$m.glb ../../assets/cars/$m.apxcar; done

cargo run --release -p apex_racing -- mountain m3gtr                 # Linux
cargo build --release -p apex_racing --target x86_64-pc-windows-gnu  # Windows .exe
```

## Test

- `APEX_PHYS=m3gtr ApexRacing` — web sürümüyle aynı senaryoyu fizikte koşturur (sonuçlar %0,1 içinde aynı).
- `APEX_TEST=cikti.png APEX_FRAMES=9000 APEX_SHOTS=60,1500 ApexRacing mountain m3gtr` — penceresiz,
  test pilotuyla sürüş, istenen karelerde ekran görüntüsü.

Lisanslar için kök README'ye bakın (araç modelleri CC BY 4.0, Dave Love).
