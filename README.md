<p align="center"><img src="public/logo.png" width="128" alt="Soya AFK"></p>

<h1 align="center">Soya AFK Client</h1>

<p align="center">Minecraft'ı açmadan hesaplarını <b>play.soyanetwork.com</b>'da AFK tut.<br>
<a href="https://dukecanx.github.io/">Web sitesi</a> · <a href="https://github.com/dukecanx/soya-afk-client/releases/latest">İndir</a></p>

## İndir

| Sistem | Dosya |
|---|---|
| Windows 10 / 11 | [Soya-AFK-Client-Setup.exe](https://github.com/dukecanx/soya-afk-client/releases/latest/download/Soya-AFK-Client-Setup.exe) |
| Linux (her dağıtım) | [Soya-AFK-Client.AppImage](https://github.com/dukecanx/soya-afk-client/releases/latest/download/Soya-AFK-Client.AppImage) |
| Debian / Ubuntu | [Soya-AFK-Client.deb](https://github.com/dukecanx/soya-afk-client/releases/latest/download/Soya-AFK-Client.deb) |

Linux'ta AppImage'i çalıştırmadan önce: `chmod +x Soya-AFK-Client.AppImage`

## Nasıl başlarım?

1. **Hesabınla sunucuya gir:** AFK'da tutacağın hesabın adıyla kendi Minecraft'ından `play.soyanetwork.com`'a bir kere gir.
2. **Bot korumasını geç:** ilk girişte çıkan "Doğrulamayı Çözün" ekranını kendin çöz.
3. **AFK Client'a ekle ve başlat:** client'ı kur, aynı hesap adını ekle, Başlat'a bas.

## Neden güvenebilirsin?

- Kodun tamamı bu depoda; her sürüm GitHub üzerinden derlenip yayınlanır.
- Microsoft şifreni istemez: giriş resmi `microsoft.com/link` sayfasında onaylanır.
- Oyun bağlantısı sadece Soya Network'e yapılır. Bunun dışında yalnızca güncellemeler için GitHub'a, oyuncu kafası görselleri için mc-heads.net'e bağlanır.
- Hesap bilgilerin yalnızca kendi bilgisayarında (`%APPDATA%\Soya AFK Client` / `~/.config/Soya AFK Client`) durur.

## Geliştirme

```bash
npm install
npm start            # uygulamayı çalıştır
npm run dist         # Windows kurulum dosyası
npm run dist:linux   # Linux AppImage + .deb
```

Uygulama Electron ile yazıldı. Her hesap ayrı bir işlemde [mineflayer](https://github.com/PrismarineJS/mineflayer) ile çalışır.

Mojang veya Microsoft ile bağlantılı değildir. Lisans: [MIT](LICENSE).
