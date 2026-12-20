export interface SettingLocaleEntry {
    name?: string;
    description?: string;
    options?: Record<string, string>;
}

export interface PluginLocaleEntry {
    name?: string;
    description: string;
    settings?: Record<string, SettingLocaleEntry>;
}

export const PLUGIN_TR_LOCALE: Record<string, PluginLocaleEntry> = {
    ActivityIcons: {
        name: "Etkinlik Simgeleri",
        description: "Sohbet ve üye listesinde kullanıcı adlarının yanında oynanan oyun veya etkinlik simgesi gösterir; üzerine gelince ayrıntıyı açar.",
        settings: {
            inChat: { description: "Sohbet mesajlarında kullanıcı adlarının yanında etkinlik simgesi göster." },
            inMemberList: { description: "Üye listesinde kullanıcı adlarının yanında etkinlik simgesi göster." },
            inDmList: { description: "DM listesinde kullanıcı adlarının yanında etkinlik simgesi göster." },
            size: {
                description: "Yuvarlak etkinlik simgesinin boyutu.",
                options: {
                    16: "Küçük (16px)",
                    18: "Dengeli (18px)",
                    20: "Büyük (20px)"
                }
            }
        }
    },
    ActivityToggle: {
        name: "Etkinlik Paylaşımı ve Oyun Gizleme",
        description: "Sustur/sağırlaştır yanına etkinlik paylaşım düğmesi ekler; belirli oyunları veya tüm gerçek oyunları (CustomRPC ve Spotify kalacak şekilde) Linux arRPC ve Windows'ta tek tıkla gizlemeni sağlar.",
        settings: {
            hiddenGamesManager: {
                name: "Oyun Gizleme Yöneticisi",
                description: "Gizlenen oyun/uygulama listesini ve 'Tüm oyunları gizle (CustomRPC kalsın)' ayarını yönet."
            }
        }
    },
    AutoBackup: {
        name: "Otomatik Yedekleme",
        description: "Ewog ayarlarını ve yerel verilerini belirlediğin aralıklarla otomatik olarak diske yedekler.",
        settings: {
            hours: {
                description: "Otomatik yedekleme aralığı.",
                options: {
                    6: "6 saat",
                    12: "12 saat",
                    24: "24 saat",
                    168: "7 gün"
                }
            }
        }
    },
    AutoUpdater: {
        name: "Otomatik Güncelleyici",
        description: "Yeni Ewog sürümlerini açılışta kontrol eder ve tek tıkla uygulama içinden günceller.",
        settings: {
            autoCheck: { name: "Otomatik Kontrol", description: "Açılışta yeni Ewog güncellemesi olup olmadığını otomatik kontrol et." },
            repo: { name: "GitHub Deposu", description: "Güncelleme kaynağı. Yalnızca resmi Gorkem-Taha/Ewog deposu kabul edilir." },
            githubToken: { name: "GitHub Erişim Anahtarı", description: "İsteğe bağlı GitHub erişim anahtarı. Yalnızca GitHub API istek limitini yükseltir." },
            checkNow: { name: "Şimdi Denetle", description: "Ewog güncelleme durumunu görüntüle ve güncellemeleri şimdi denetle." }
        }
    },
    ChannelListUI: {
        name: "Kanal Listesi Arayüzü",
        description: "Kanal listesinin üstüne hızlı arama, okunmamış ve sesli kanal filtre çubuğu ile modern kart görünümü ekler.",
        settings: {
            showQuickFilter: { description: "Kanal listesinin üstünde hızlı arama ve okunmamış/sesli kanal filtre çubuğunu göster." },
            modernChannelRows: { description: "Sunucu kanal listesine modern buzlu cam satır görünümü uygula." }
        }
    },
    ChatArchive: {
        name: "Sohbet Arşivi",
        description: "Herhangi bir DM, grup sohbeti veya sunucu kanalını mesajları ve ekleriyle birlikte bilgisayarına dışa aktarır."
    },
    ChatInputUI: {
        name: "Sohbet Çubuğu Arayüzü",
        description: "Mesaj yazma çubuğuna modern yüzen buzlu cam görünümü ve sadeleştirilmiş düzen uygular.",
        settings: {
            floatingComposer: { description: "Mesaj yazma çubuğunu yüzen buzlu cam görünümüne geçir." },
            modernReplies: { description: "Yanıt önizlemelerine vurgu çizgili modern kart görünümü uygula." },
            glassCodeblocks: { description: "Kod bloklarını yuvarlatılmış buzlu cam çerçeve ile güzelleştir." }
        }
    },
    ClientBoost: {
        name: "İstemci Hızlandırıcı ve Araçlar",
        description: "Arka plan uyku modu, izole mesaj kaydırma, düşük bellek Electron bayrakları, yanlışlıkla sese girme koruması, DM/AFK engeli, Spotify durmama, sistem ses düzeyi, hızlı tepki artırıcı ve takip link temizleyici sunar.",
        settings: {
            sleepOnBlur: { description: "Pencere odak dışına çıktığında veya gizlendiğinde arka plan animasyonlarını ve medyayı duraklatır." },
            isolatedScrolling: { description: "Mesaj öğelerini CSS yalıtımıyla ayırarak uzun kanallarda daha akıcı kaydırma sağlar." },
            noMessageFade: { description: "Mesaj ve açılır pencere geçiş efektlerini kapatarak arayüz tepkisini hızlandırır." },
            electronMemoryBoost: { description: "Başlangıçta Electron düşük bellek ve GPU bayraklarını uygular (1 GB JavaScript bellek sınırı dâhil). Çok sayıda sunucuda veya büyük veri paketlerinde Discord çökerse kapat." },
            voiceJoinGuard: {
                description: "Yanlışlıkla ses kanalına katılmayı önlemek için ses kanalına girerken onay penceresi gösterir.",
                options: {
                    off: "Kapalı",
                    confirm: "Onay Penceresi"
                }
            },
            voiceGuardMinUsers: { description: "Ses kanalı uyarısının devreye girmesi için kanalda bulunması gereken en az kişi sayısı (0 = her zaman uyar)." },
            keepDmCalls: { description: "Özel mesaj aramalarında yalnız kalındığında otomatik zaman aşımını devre dışı bırakır." },
            noAfkMove: { description: "Hareketsiz kalındığında sunucunun seni otomatik olarak AFK ses kanalına taşımasını engeller." },
            spotifyKeepPlaying: { description: "Sesli sohbette konuşurken Spotify çalmasının otomatik duraklatılmasını önler." },
            keepSpotifyActivity: { description: "Hareketsiz durumda olsan bile Spotify dinleme etkinliğinin görünmeye devam etmesini sağlar." },
            systemSoundVolume: { description: "Sesli sohbeti etkilemeden Discord sistem ve bildirim seslerinin düzeyini yüzde olarak ayarlar." },
            quickReactionsCount: { description: "Mesaj üzerine gelindiğinde hızlı tepki çubuğunda gösterilecek emoji sayısını belirler." },
            cleanTrackingLinks: { description: "Gönderilen mesajlardaki bağlantılardan izleme parametrelerini temizler; kod bloklarına dokunmaz." }
        }
    },
    CommandSpotlight: {
        name: "Komut Paleti (Spotlight)",
        description: "Ctrl+Shift+P kısayoluyla kanallar, sunucular, tema paletleri ve hızlı eylemler arasında anlık arama açar.",
        settings: {
            shortcutCtrlShiftP: { description: "Ctrl+Shift+P kısayolu ile Spotlight komut paletini aç." },
            shortcutAltSpace: { description: "Alt+Space kısayolu ile Spotlight komut paletini aç." }
        }
    },
    CustomBackground: {
        name: "Özel Arka Plan",
        description: "Masaüstü duvar kağıdı senkronizasyonu, WebGL GPU Aurora shader, özel video/GIF/resim arka planları, Bukalemun tema uyumu ve akıllı otomatik duraklatma sunar.",
        settings: {
            mode: {
                description: "Aktif arka plan kaynağını seç.",
                options: {
                    default: "Varsayılan (Tema)",
                    aurora: "Aurora GPU Shader (WebGL)",
                    desktop: "Masaüstü Duvar Kağıdı (Otomatik Senkron)",
                    custom: "Özel Dosya veya Bağlantı"
                }
            },
            autoPauseOnBlur: { description: "Pencere arka plandayken video ve GPU shader arka planını otomatik duraklat." },
            autoPauseOnStream: { description: "Ekran paylaşımı yaparken video ve GPU shader arka planını otomatik duraklat." },
            desktopSyncIntervalSec: { description: "Masaüstü duvar kağıdı değişiklik kontrol aralığı (saniye, 5-300)." }
        }
    },
    DailySummary: {
        name: "Günlük Özet",
        description: "Her günün ilk açılışında bir önceki günün etkinlik özetini Raporlar Merkezine ekler.",
        settings: {
            summary: { description: "Her günün ilk açılışında dünün özetini Raporlar Merkezine gönder." },
            games: { description: "Oynadığın oyunların süresini say." }
        }
    },
    DirectMessageUI: {
        name: "Gelişmiş DM Arayüzü",
        description: "DM kenar çubuğunu anlık arama, okunmamış/çevrimiçi filtreleri, favori sohbetler ve modern kart tasarımıyla yeniler.",
        settings: {
            density: {
                description: "DM kartlarının görünüm yoğunluğu.",
                options: {
                    comfortable: "Rahat (modern kartlar)",
                    compact: "Kompakt (daha fazla sohbet)"
                }
            },
            favoriteOrder: {
                description: "Favori DM'lerin sıralama biçimi.",
                options: {
                    custom: "Özel sıra (eklediğin / taşıdığın sıra)",
                    recent: "Son mesaja göre"
                }
            },
            showStatusText: { description: "DM kartlarında özel durum, oyun veya kullanıcı adı alt satırını göster." },
            favoritesCollapsed: { description: "Favoriler bölümünü daralt." }
        }
    },
    EndToEndEncryption: {
        name: "Uçtan Uca Şifreleme",
        description: "Seçili DM sohbetleri için cihaz içi anahtar değişimiyle yerel uçtan uca mesaj şifrelemesi sağlar.",
        settings: {
            off: { description: "Şifrelemenin kapatıldığı DM'ler." }
        }
    },
    EnhancedRoleStyles: {
        name: "Gelişmiş Rol Stilleri",
        description: "Gelişmiş ve gradyan rol renk stillerini sohbet, üye listesi, ses kanalları ve etiketlerde görünür kılar.",
        settings: {
            styleMode: {
                description: "Gelişmiş rol renklerinin nasıl uygulanacağını seç.",
                options: {
                    "auto-gradient": "Otomatik Gradyan (Herkes İçin Gelişmiş Rol Stili)",
                    holographic: "Holografik Parlama (Tüm Roller)",
                    "discord-only": "Yalnızca Sunucunun Kendi Gelişmiş Rolleri"
                }
            },
            chatMentions: { description: "Sohbet bahsetmelerinde ve mesaj kutusunda rol rengi ve gradyanı göster." },
            memberList: { description: "Üye listesi rol başlıklarında rol rengi ve gradyanı göster." },
            voiceUsers: { description: "Sesli kanaldaki kullanıcı adlarında rol rengi ve gradyanı göster." },
            reactorsList: { description: "Tepki verenler listesinde rol rengi ve gradyanı göster." },
            pollResults: { description: "Anket sonuçlarında rol rengi ve gradyanı göster." },
            bothRoleDotAndColor: { description: "Hem rol noktasını hem renkli veya gradyanlı ismi birlikte göster ve noktaya tıklayınca rengi panoya kopyala." },
            animateGradient: { description: "Gradyan rol renklerinde hafif akıcı kayma animasyonu oynat." },
            colorChatMessages: { description: "Mesaj metinlerini de yazarın rol rengiyle hafifçe renklendir." },
            messageSaturation: { description: "Mesaj metni renklendirme yoğunluğu." }
        }
    },
    FocusMode: {
        name: "Odak Modu",
        description: "Belirlediğin süre boyunca dikkat dağıtıcı bildirimleri susturur ve süre bitince kaçırdıklarını özetler.",
        settings: {
            duration: {
                description: "Odak modu ne kadar sürsün?",
                options: {
                    0: "Ben kapatana kadar",
                    25: "25 dakika",
                    50: "50 dakika",
                    90: "90 dakika"
                }
            },
            dms: { description: "Odak modundayken gelen DM'ler için bildirim göster." },
            quietHours: { description: "Sessiz saatlerde odak modunu kendiliğinden aç ve kapat." },
            quietStart: { description: "Sessiz saatlerin başlangıcı (SS:DD)." },
            quietEnd: { description: "Sessiz saatlerin bitişi (SS:DD)." },
            quietWeekdays: { description: "Sessiz saatleri sadece hafta içi başlayan gecelerde uygula." }
        }
    },
    HeaderBarUI: {
        name: "Üst Çubuk Arayüzü",
        description: "Pencere ve kanal başlık çubuğuna modern buzlu cam görünümü ve temiz hizalama uygular.",
        settings: {
            glassBar: { description: "Üst pencere ve kanal başlık çubuğuna buzlu cam görünümü uygula." },
            showVoicePill: { description: "Sesteyken üst çubukta tıklanabilir canlı ses kapsülünü göster." },
            showPing: { description: "Ses kapsülünde anlık gecikmeyi (ms) göster." },
            showDuration: { description: "Ses kapsülünde seste geçen süreyi göster." }
        }
    },
    HiddenChannels: {
        name: "Gizli Kanallar",
        description: "Erişiminin olmadığı gizli ve kilitli sunucu kanallarını izin dökümü, rol listesi ve canlı ses bilgisiyle gösterir.",
        settings: {
            showMode: {
                description: "Gizli kanalların kanal listesinde nasıl işaretleneceğini seç.",
                options: {
                    0: "Kanal ikonu yerine kilit simgesi",
                    2: "Sağda göz simgesi",
                    1: "Sağda kilit simgesi"
                }
            },
            channelStyle: {
                description: "Gizli kanalların görünüm stilini seç.",
                options: {
                    0: "Klasik",
                    1: "Soluk (Susturulmuş gibi)",
                    2: "Okunmamış Göster",
                    3: "Soluk ve Okunmamış Göster"
                }
            },
            showHiddenVoiceMembers: { description: "Gizli veya kilitli ses kanallarında o an seste olan kullanıcıları canlı göster." },
            showDeniedOverrides: { description: "İzin dökümünde açıkça engellenen (DENY) rol ve kullanıcıları da göster." },
            defaultDropdownOpen: { description: "Gizli kanal inceleme ekranında izin dökümü varsayılan olarak açık gelsin." },
            showHeaderButton: { description: "Üst çubukta 'Sunucudaki Gizli Kanallar' özet butonunu göster." },
            showGuildContextMenu: { description: "Sunucu sağ tık menüsüne 'Gizli Kanalları Listele' seçeneği ekle." }
        }
    },
    LinkShield: {
        name: "Bağlantı Kalkanı",
        description: "Maskelenmiş kimlik avı bağlantıları, riskli dosya uzantıları ve kısaltılmış linkler için mesaj altında uyarı gösterir.",
        settings: {
            warnings: { description: "Riskli link ve dosya içeren mesajların altında uyarı göster." },
            confirmRisky: { description: "Riskli bir linke tıklayınca açmadan önce gerçek adresi göster ve onay iste." },
            quarantine: { description: "Arkadaşın olmayan birinin DM'indeki linkleri açmadan önce onay iste." },
            trusted: { description: "Arkadaşın olmasa da güvendiğin kişiler." }
        }
    },
    LiteMode: {
        name: "Hafif ve Oyun Modu",
        description: "Düşük donanımlı sistemler ve oyun sırası için animasyon, bulanıklık, gölge, hareketli varlık ve arka plan medyasını tek tıkla veya oyundayken otomatik kapatır.",
        settings: {
            activationMode: {
                description: "Hafif Modun ne zaman devreye gireceğini belirle.",
                options: {
                    always: "Her Zaman Aktif (En Düşük Kaynak Kullanımı)",
                    "game-only": "Yalnızca Oyun Açıkken Otomatik Aktif",
                    manual: "Yalnızca Üst Çubuktan Elle Açılınca"
                }
            },
            showHeaderButton: { description: "Üst çubukta tek tıkla Hafif Mod aç-kapa butonu göster." },
            gameToast: { description: "Oyun algılanınca Hafif Mod açılıp kapandığında kısa bildirim göster." },
            disableAnimations: { description: "Tüm CSS animasyonlarını ve geçiş efektlerini kapat." },
            disableBlurAndShadows: { description: "Tüm bulanıklık (backdrop-filter/blur) ve gölge efektlerini kapat." },
            disableAnimatedAssets: { description: "Hareketli profil efektlerini, çerçeveleri, afişleri ve rozet parlamalarını kapat." },
            disableRoleStyles: { description: "Discord'un gelişmiş/gradyan rol renk stillerini ve isim plakalarını kapat." },
            disableGifAndEmojiEffects: { description: "GIF, çıkartma ve tepki hover/animasyon efektlerini sadeleştir." },
            pauseBackgroundMedia: { description: "Özel Arka Plan video/duvar kağıdını duraklat ve gizle." },
            simplifyLayout: { description: "Sohbet, üye listesi ve kenar çubuğunu sadeleştir (düşük GPU/DOM yükü)." },
            sleepOnBlur: { description: "Pencere arka plana veya simge durumuna alındığında animasyonları ve arka plan medyasını otomatik uyut." },
            smoothScrollIsolation: { description: "Mesaj listesini tarayıcı katmanında izole et (yüksek yenileme hızlı ekranlarda daha akıcı kaydırma ve düşük bellek)." },
            noMessageFade: { description: "Yeni ve silinen mesajlardaki yavaş solma geçişlerini kaldır." }
        }
    },
    MediaAlbum: {
        name: "Medya Albümü",
        description: "Beğendiğin avatar, fotoğraf ve medyaları cihazında şifreli veya düzenli yerel albümlerde saklar.",
        settings: {
            activeAlbum: { description: "Yeni medyanın kaydedileceği albüm." }
        }
    },
    MediaSaver: {
        name: "Medya Kaydedici",
        description: "Profil fotoğrafı ve profil afişine tıklayıp büyütme ile büyütülmüş resim/videolara sağ tıkla orijinal çözünürlükte kaydetme ve kopyalama desteği ekler.",
        settings: {
            preferOriginalQuality: { description: "Discord medya proxy kırpmalarını kaldırıp profil fotoğrafı, afiş, resim ve videoları 4096px orijinal çözünürlükte kaydet." },
            enableProfileZoom: { description: "Kullanıcı profilindeki profil fotoğrafına veya profil afişine tıklayınca tam boyutta büyüt ve sağ tıkla kaydetmeyi aç." },
            enableLightboxFallback: { description: "Büyütülmüş resim, video, avatar ve afişlerde Discord sağ tık menüsü açılmazsa Ewog kaydetme menüsünü aç." }
        }
    },
    MemberListUI: {
        name: "Üye Listesi Arayüzü",
        description: "Üye listesine modern buzlu cam kart görünümü ve sadeleştirilmiş satır vurgusu uygular.",
        settings: {
            glassMembers: { description: "Üye listesine buzlu cam kart görünümü uygula." },
            showVoiceMiniCard: { description: "Sesteyken sol altta profilinin üstünde canlı ses odası mini kartını göster." }
        }
    },
    MentionTracker: {
        name: "Etiket Takipçisi",
        description: "Seni veya sahip olduğun rolleri etiketleyen mesajları anlık olarak yakalar ve Raporlar Merkezine kaydeder.",
        settings: {
            roles: { description: "Sahip olduğun rollerin etiketlenmesini de raporla." },
            everyone: { description: "@everyone ve @here etiketlerini de raporla." },
            keywords: { description: "Sunucularda ve gruplarda geçtiğinde raporlanacak kelimeler. Her satıra bir kelime yaz." }
        }
    },
    MessageLogger: {
        name: "Mesaj Kayıt Defteri",
        description: "Silinen ve düzenlenen mesajları yerel olarak kaydeder ve sohbette kırmızı/vurgulu biçimde görünür tutar.",
        settings: {
            logDeletes: { description: "Silinen mesajları sohbette kırmızı vurgulu olarak tut." },
            logEdits: { description: "Düzenlenen mesajların eski hâllerini kaydet ve göster." },
            logDeletedAttachments: { description: "Düzenleme veya silme sırasında kaldırılan ekleri görünür tut." },
            deleteStyle: {
                description: "Silinen mesaj görünüm stili.",
                options: {
                    overlay: "Kırmızı Arka Plan (Önerilen)",
                    text: "Kırmızı Metin"
                }
            },
            inlineEdits: { description: "Eski düzenleme sürümlerini doğrudan mesajın üstünde göster." },
            ignoreBots: { description: "Bot mesajlarını yoksay." },
            ignoreSelf: { description: "Kendi sildiğin/düzenlediğin mesajları yoksay." },
            ignoreSelfEdits: { description: "Kendi düzenlemelerini yoksay (silmeleri yine tut)." }
        }
    },
    MessageTemplates: {
        name: "Mesaj Şablonları",
        description: "Sık kullandığın doldurulabilir mesaj şablonlarını saklar ve tek tıkla sohbet kutusuna yerleştirir."
    },
    MetadataGuard: {
        name: "EXIF ve Meta Veri Koruması",
        description: "Gönderdiğin fotoğraf ve videolardaki konum, cihaz ve EXIF meta verilerini göndermeden önce tespit edip temizler.",
        settings: {
            mode: {
                description: "Gönderdiğin fotoğraf ve videolarda gizli bilgi bulununca ne yapılsın?",
                options: {
                    clean: "Temizle ve bildir",
                    ask: "Göndermeden önce sor",
                    warn: "Sadece uyar, temizleme"
                }
            },
            archive: { description: "Gönderdiğin dosyaları Raporlar Merkezinde arşivle." },
            thumbnails: { description: "Arşivde fotoğraflar için küçük önizleme sakla." }
        }
    },
    ModerationRadar: {
        name: "Moderasyon Radarı",
        description: "Arkadaşlıktan çıkarılma, zaman aşımı, sunucu susturması ve sunucudan çıkarılma olaylarını takip edip raporlar.",
        settings: {
            friends: { description: "Seni arkadaşlıktan çıkaranları raporla." },
            requests: { description: "Geri çekilen ve reddedilen arkadaşlık isteklerini raporla." },
            voice: { description: "Sesli kanalda susturulma, sağırlaştırılma, taşınma veya çıkarılma olaylarını raporla." },
            timeouts: { description: "Zaman aşımı aldığında veya kaldırıldığında raporla." },
            lookupActor: { description: "Denetim kaydı yetkin olan sunucularda işlemi kimin yaptığını göster." },
            offline: { description: "Discord kapalıyken olanları açılışta raporla." }
        }
    },
    MusicControls: {
        name: "Müzik Kontrolleri",
        description: "Sol alt profil alanının üstüne sistem medya oynatıcı kontrolleri (Spotify/MPRIS2/GSMTC) ve canlı senkron şarkı sözleri ekler.",
        settings: {
            showWhenPaused: { description: "Müzik duraklatıldığında da oynatıcıyı göster." },
            preferSpotifyConnect: { description: "Spotify açıkken Discord Spotify Connect API'sini (çalma listesi + ses/karıştır/tekrar) tercih et." },
            showVolume: { description: "Ses seviyesi kontrolünü göster." },
            showPlaylists: { description: "Çalma listesi seçici butonunu göster." },
            showLyrics: { description: "Şarkı sözleri (senkron karaoke) butonunu göster." },
            autoDuckEnabled: {
                name: "Konuşurken Müziği Otomatik Kıs (Auto-Duck)",
                description: "Sesli kanalda biri konuşurken müzik sesini otomatik olarak düşürür, sessizlik olunca geri yükseltir."
            },
            autoDuckLevel: {
                name: "Kısma Ses Seviyesi (%)",
                description: "Sesli sohbette konuşma algılandığında müziğin düşürüleceği hedef ses yüzdesi."
            },
            autoDuckTrigger: {
                name: "Otomatik Kısma Tetikleyicisi",
                description: "Kim konuştuğunda müziğin sesi kısılsın?",
                options: {
                    others: "Başkaları konuştuğunda (Önerilen)",
                    anyone: "Herhangi biri konuştuğunda (ben dâhil)",
                    self: "Yalnızca ben konuştuğumda"
                }
            },
            autoDuckReleaseMs: {
                name: "Geri Yükseltme Gecikmesi (ms)",
                description: "Konuşma bittikten sonra müziğin eski seviyesine dönmesi için beklenecek sessizlik süresi."
            }
        }
    },
    NoTrack: {
        name: "İzleme Engelleyici",
        description: "Discord'un izleme (analitik/'science'), metrik ve Sentry çökme raporlamasını devre dışı bırakır.",
        settings: {
            disableAnalytics: {
                name: "Analitikleri Devre Dışı Bırak",
                description: "Discord'un izleme analitiklerini engelle."
            },
            disableStackDumping: {
                name: "Çökme Yığın İzi Dökümü",
                description: "Discord çöktüğünde konsola yerel yığın izi yazdır. Tam yeniden başlatma gerekir."
            },
            allowBadgeTracking: {
                name: "Rozet İlerlemesi İzlemeye İzin Ver",
                description: "Rozet ilerlemeni takip etmek için gereken olayları (ör. oynanan saat, yayın yapılan saat) göndermeye devam et."
            }
        }
    },
    NotificationRules: {
        name: "Bildirim Kuralları",
        description: "Sohbet ve sunucu bildirimlerini anında göster, sustur veya günlük özete yönlendir şeklinde kural bazlı yönetir.",
        settings: {
            rules: { description: "Kanal ve sunucu bildirim kuralları." },
            hour: { description: "Biriken bildirimlerin özet saati." }
        }
    },
    PerformanceMonitor: {
        name: "Performans İzleyici",
        description: "Her eklentinin tahmini CPU, GPU, bellek ve IPC tüketimini canlı FPS/RAM metrikleriyle Raporlar Merkezinde gösterir."
    },
    PermissionPreview: {
        name: "İzin Önizleme",
        description: "Kanal rol izinlerini kaydetmeden önce hangi üyelerin erişim kazanıp kaybedeceğini önizler."
    },
    PlatformIndicators: {
        name: "Platform Göstergeleri",
        description: "Kullanıcıların Masaüstü, Mobil veya Tarayıcı üzerinden çevrimiçi olduğunu adlarının yanında küçük simgelerle gösterir.",
        settings: {
            inChat: { description: "Sohbet mesajlarında platform simgesi göster." },
            inMemberList: { description: "Üye listesinde platform simgesi göster." },
            inProfile: { description: "Kullanıcı profillerinde platform simgesi göster." },
            inDmList: { description: "DM listesinde platform simgesi göster." },
            showBots: { description: "Bot hesapları için de platform simgesi göster." },
            colorMobileIndicator: { description: "Mobil durum simgesini kullanıcının durum rengiyle uyumlu yap." }
        }
    },
    PrivacyLock: {
        name: "Gizlilik Kilidi",
        description: "İstemciye PIN kilidi ekler; açılışta ve boşta kalınca kilitler, seçtiğin sunucu, kanal ve DM'leri gizler.",
        settings: {
            lockOnStart: { description: "Ewog açılınca otomatik olarak kilitle." },
            idleMinutes: {
                description: "Belirli bir süre işlem yapılmazsa otomatik olarak kilitle.",
                options: {
                    0: "Kapalı",
                    5: "5 dakika",
                    10: "10 dakika",
                    15: "15 dakika",
                    30: "30 dakika",
                    60: "1 saat"
                }
            },
            lockOnHide: { description: "Pencere küçültülünce ya da sistem tepsisine gizlenince kilitle." },
            hotkey: { description: "Ctrl+L kısayolu ile hemen kilitle." },
            lockSettings: { description: "Ayarları açmadan önce PIN iste." },
            secretsMinutes: {
                description: "Kilidi açılan gizli sunucu ve sohbetlerin görünür kalma süresi.",
                options: {
                    5: "5 dakika",
                    15: "15 dakika",
                    30: "30 dakika",
                    60: "1 saat"
                }
            },
            voiceOnLock: {
                description: "Sesli kanaldayken kilitlenince yapılacak işlem. Kilit açılınca eski haline döner.",
                options: {
                    mute: "Mikrofonu kapat",
                    deafen: "Sağırlaştır",
                    disconnect: "Sesten çık",
                    none: "Hiçbir şey yapma"
                }
            },
            systemLock: { description: "Sistem ekranı kilitlenince Ewog'u da otomatik olarak kilitle." },
            sanitizeNotifications: { description: "Kilitliyken bildirimlerde göndereni ve mesaj içeriğini gizle." },
            anonymousDmNotifications: { description: "Gizli DM ve gruplara mesaj gelince gönderen ve içeriği göstermeden bildir." },
            hiddenGuilds: { description: "Gizli sunucular." },
            hiddenChannels: { description: "Gizli DM ve grup sohbetleri." }
        }
    },
    ProfileHistory: {
        name: "Profil Geçmişi",
        description: "Arkadaşlarının ad, kullanıcı adı ve profil fotoğrafı değişikliklerini kaydeder; büyük önizleme ve indirme sunar.",
        settings: {
            report: { description: "Arkadaşların adını veya profil resmini değiştirdiğinde Raporlar Merkezine raporla." },
            offline: { description: "Discord kapalıyken yapılan profil değişikliklerini açılışta raporla." }
        }
    },
    ReplyThreads: {
        name: "Sohbet Dalları",
        description: "Mesajlara verilen doğrudan ve iç içe yanıtları okunabilir bir konuşma ağacı görünümünde açar."
    },
    ReportsHub: {
        name: "Raporlar Merkezi",
        description: "Etiketler, rol değişimleri, moderasyon radarı, ses günlüğü, ekran kayıtları, hesap güvenliği ve performans verilerini tek yerel merkezde toplar.",
        settings: {
            notify: { description: "Yeni Ewog raporu geldiğinde masaüstü bildirimi göster (kapalıyken de raporlar kaydedilir)." },
            suppressStartupBurst: {
                name: "Başlangıç Bildirim Selini Engelle",
                description: "Discord açılırken kapalı kaldığı sürede biriken raporların tek tek bildirim patlatmasını önler (raporlar yine kaydedilir)."
            },
            showStartupSummary: {
                name: "Başlangıçta Tek Özet Bildirim Göster",
                description: "Discord kapalıyken biriken raporları açılışta tek bir özet bildirimde toplar (tamamen sessiz açılış için kapat)."
            },
            muteWhileGaming: { description: "Bir oyun oynarken masaüstü bildirimlerini otomatik olarak sustur." },
            vipBypassGameMute: { description: "Her zaman bildir (VIP) olarak işaretlenen kişilerin oyundayken de bildirim göndermesine izin ver." },
            muteWhenDnd: { description: "Discord durumun Rahatsız Etmeyin (DND) iken bildirimleri sustur." },
            muteWhileStreaming: { description: "Ekran paylaşırken / yayındayken bildirimleri sustur." },
            quietHoursEnabled: { description: "Sessiz saat aralığında masaüstü bildirimlerini otomatik sustur." },
            quietStart: { description: "Sessiz saat başlangıç saati." },
            quietEnd: { description: "Sessiz saat bitiş saati." },
            categoryNotify: { description: "Kategori bazlı bildirim anahtarları." },
            userOverrides: { description: "Kişiye özel bildirim kuralları." }
        }
    },
    RoleChanges: {
        name: "Rol Değişimleri",
        description: "Sunucularda eklenen ve kaldırılan rolleri yeşil/kırmızı vurgulu olarak ve mümkünse kimin değiştirdiğiyle birlikte kaydeder.",
        settings: {
            offline: { description: "Discord kapalıyken yapılan rol değişimlerini açılışta raporla." },
            lookupActor: { description: "Denetim kaydı yetkin olan sunucularda rolü kimin eklediğini veya aldığını göster." }
        }
    },
    ScreenRecorder: {
        name: "Ekran ve Ses Kaydedici",
        description: "Kısayollarla ekran görüntüsü ve mikrofon + sistem sesi destekli ekran kaydı alıp Raporlar galerisine kaydeder.",
        settings: {
            onlyInVoice: { description: "Yakalama kısayollarını yalnızca sesli kanaldayken etkinleştir." },
            screenshotShortcut: { description: "Ekran görüntüsü alma kısayolu (örn. Alt+Shift+S)." },
            recordShortcut: { description: "Ekran kaydını başlatma/durdurma kısayolu (örn. Alt+Shift+R)." },
            copyScreenshot: { description: "Alınan ekran görüntüsünü panoya da kopyala." },
            recordFps: {
                description: "Ekran kaydı kare hızı (FPS).",
                options: {
                    30: "30 FPS",
                    60: "60 FPS"
                }
            },
            recordQuality: {
                description: "Ekran kaydı görüntü kalitesi.",
                options: {
                    medium: "Orta (4 Mbps)",
                    high: "Yüksek (8 Mbps)"
                }
            },
            captureMicAudio: { description: "Ekran kaydına kendi mikrofon sesini dahil et." },
            captureOthersAudio: { description: "Ekran kaydına sistem ve ses kanalı sesini dahil et." }
        }
    },
    SendConfirmation: {
        name: "Gönderim Onayı",
        description: "Seçtiğin sohbetlerde ve @everyone/@here içeren mesajlarda göndermeden önce hedef kanal onayı ister.",
        settings: {
            channels: { description: "Her gönderimde onay istenecek sohbetler." },
            bulkMentions: { description: "Toplu etiket içeren sunucu mesajlarını göndermeden önce onay iste." },
            similarChannels: { description: "Erişebildiğin başka bir sunucuda aynı adlı kanal varsa onay iste." }
        }
    },
    SensitiveDataGuard: {
        name: "Hassas Veri Koruması",
        description: "Göndermeden önce mesajında kimlik no, IBAN, kart numarası, parola veya API anahtarı tespit ederse uyarır.",
        settings: {
            contacts: { description: "Telefon numarası ve e-posta adresleri için de uyar." },
            edits: { description: "Düzenlenen mesajları da tara." }
        }
    },
    ServerBots: {
        name: "Sunucudaki Botlar",
        description: "Aktif sunucudaki tüm botları yönetici yetkisi, risk düzeyi, doğrulama durumu ve rolleriyle listeler.",
        settings: {
            showHeaderButton: { description: "Üst çubukta 'Sunucudaki Botlar' düğmesini göster." },
            highlightAdminBots: { description: "Yönetici yetkisine sahip botları uyarı etiketiyle vurgula." }
        }
    },
    ServerChannelMap: {
        name: "Sunucu Kanal Haritası",
        description: "Sunucudaki tüm erişilebilir kanalları kategorilere göre düzenli bir harita görünümünde listeler."
    },
    ServerDock: {
        name: "Sunucu Dock",
        description: "Sunucu listesini ekranın altına dock biçiminde taşır; sürükle-bırak klasörleme, ses önizleme ve tek tıkla okundu işaretleme sunar.",
        settings: {
            iconSize: {
                description: "Dock sunucu simgelerinin boyutu.",
                options: {
                    40: "Kompakt (40px)",
                    46: "Dengeli (46px)",
                    52: "Büyük (52px)"
                }
            },
            magnify: { description: "Fare üzerine geldiğinde dock simgelerini akıcı biçimde büyüt." },
            autoHide: { description: "Dock'u otomatik gizle; fareyi ekranın alt kenarına getirince göster." },
            showReportsShortcut: { description: "Dock'ta Ewog Raporları kısayol simgesini göster." }
        }
    },
    Settings: {
        name: "Ayarlar",
        description: "Ewog ayarlar arayüzünü ve hata ayıklama bilgilerini ekler.",
        settings: {
            settingsLocation: {
                name: "Ayarlar Konumu",
                description: "Ewog ayarlar bölümünün Discord ayarlar menüsünde nerede görüneceğini seç.",
                options: {
                    top: "En üstte",
                    aboveNitro: "Faturalandırma bölümünün üstünde",
                    belowNitro: "Faturalandırma bölümünün altında",
                    aboveActivity: "Oyunlar ve Uygulamalar bölümünün üstünde",
                    belowActivity: "Oyunlar ve Uygulamalar bölümünün altında",
                    bottom: "En altta"
                }
            },
            includeEwogInfoWhenCopying: {
                name: "Kopyalarken Ewog Bilgisini Dahil Et",
                description: "Ayarlar sayfasının sol altındaki sürüm bilgisine tıklandığında Ewog bilgilerini de (Ewog, Electron, Chromium) kopyala."
            }
        }
    },
    SettingsBackup: {
        name: "Ayar Yedekleme",
        description: "Tüm Ewog eklenti ayarlarını, raporlarını ve yerel verilerini tek bir yedek dosyasına aktarır ve geri yükler."
    },
    StreamPrivacy: {
        name: "Yayın Gizlilik Modu",
        description: "Ekran paylaşımı sırasında DM'leri, kullanıcı adlarını, avatarları, ses kanallarını ve isteğe bağlı sohbet/sunucuları tek tıkla bulanıklaştırır, bildirim önizlemelerini gizler.",
        settings: {
            blurAmount: {
                name: "Bulanıklık Şiddeti",
                description: "Yayın Gizliliği açıkken hassas alanlara uygulanan piksel cinsinden bulanıklık şiddeti."
            },
            blurMessages: {
                name: "Mesajları Bulanıklaştır",
                description: "Sohbet mesaj içeriklerini, yerleştirmeleri, ekleri ve yanıtları bulanıklaştır."
            },
            blurServers: {
                name: "Sunucuları ve Kanalları Bulanıklaştır",
                description: "Sunucu listesi/dock simgelerini, sunucu başlıklarını ve kanal adlarını bulanıklaştır."
            },
            unblurOnHover: {
                name: "Üzerine Gelince Netleştir",
                description: "Fareyle üzerine gelinen öğenin bulanıklığını geçici olarak kaldır (yayında yanlışlıkla sızıntı olmaması için kapalı bırak)."
            }
        }
    },
    StreamViewers: {
        name: "Yayın İzleyicileri",
        description: "Ekran paylaştığında sol altta profilinin üstünde yayınını kimlerin izlediğini küçük avatarlarıyla gösterir.",
        settings: {
            showWhenEmpty: { description: "Henüz kimse yayını izlemiyorken de 'Henüz izleyen yok' çubuğunu göster." },
            maxAvatars: {
                description: "Aynı anda gösterilecek en fazla izleyici profil fotoğrafı sayısı.",
                options: {
                    4: "4 avatar",
                    7: "7 avatar (Varsayılan)",
                    10: "10 avatar"
                }
            }
        }
    },
    ThemePalette: {
        name: "Tema Paleti",
        description: "Tema renk paletini canlı olarak değiştirir ve Özel Arka Plan ile uyumlu Bukalemun otomatik renk modunu sunar.",
        settings: {
            palette: {
                description: "Ewog arayüzü için aktif tema paletini seç.",
                options: {
                    default: "Varsayılan (Ewog Teması)",
                    "purple-neon": "Mor Neon",
                    "night-teal": "Gece Turkuazı",
                    "obsidian-rose": "Koyu Obsidyen",
                    dynamic: "Dinamik Sunucu Rengi",
                    chameleon: "Bukalemun (Duvar Kağıdı Rengi)"
                }
            }
        }
    },
    TimestampBuilder: {
        name: "Zaman Damgası Oluşturucu",
        description: "Sohbet çubuğundan veya /zaman (İngilizce: /timestamp) komutuyla canlı önizlemeli dinamik Discord zaman damgaları ve geri sayımlar oluşturur."
    },
    TurkishTextFixer: {
        name: "Türkçe Karakter Düzeltici",
        description: "Gönderilen mesajlardaki Türkçe karakter hatalarını isteğe bağlı olarak otomatik düzeltir.",
        settings: {
            active: { description: "Gönderilen mesajlardaki Türkçe karakterleri düzelt. Sohbet kutusundaki Ç düğmesiyle de açılıp kapanır." },
            edits: { description: "Düzenlenen mesajlara da uygula." }
        }
    },
    UndoSend: {
        name: "Gönderimi Geri Al",
        description: "Mesajları göndermeden önce birkaç saniye bekletir ve bu süre içinde tek tıkla iptal etmeni sağlar.",
        settings: {
            seconds: {
                description: "Mesajlar gönderilmeden önce kaç saniye beklensin?",
                options: {
                    3: "3 saniye",
                    5: "5 saniye",
                    10: "10 saniye",
                    20: "20 saniye"
                }
            },
            scope: {
                description: "Nerede uygulansın?",
                options: {
                    all: "Her yerde",
                    guilds: "Sadece sunucularda",
                    dms: "Sadece DM ve gruplarda"
                }
            }
        }
    },
    UnifiedSearch: {
        name: "Birleşik Arama",
        description: "Kayıtlı raporları, bildirim geçmişini ve gönderilen dosyaları tek bir arama ekranında filtreler."
    },
    UserNotes: {
        name: "Kişi Notları",
        description: "Kullanıcı profillerine yalnızca cihazında saklanan özel notlar ekler ve aramanı sağlar."
    },
    UserSummary: {
        name: "Kullanıcı Özeti",
        description: "Herhangi bir kullanıcı kimliği için etkileşim istatistiklerini, rapor kayıtlarını ve geçmiş özetini tek pencerede gösterir."
    },
    UsernameDisplay: {
        name: "Kullanıcı Adı ve Renkler",
        description: "Sohbette görünen adın yanında kullanıcı adını gösterir ve arkadaş/engelli/normal kullanıcıları özel renklerle ayırır.",
        settings: {
            inChat: { description: "Sohbet mesajlarında görünen adın yanında kullanıcı adını göster." },
            relationshipColors: { description: "Arkadaşları mor, engellenenleri koyu kırmızı, diğer kişileri turkuaz renklendir." },
            colorPriority: {
                description: "Sunucu rol renkleri ile ilişki renklerinin öncelik sırasını seç.",
                options: {
                    "role-first": "Sunucu Rol Rengi Öncelikli (Rolü yoksa ilişki rengi)",
                    "relationship-always": "Her Zaman İlişki Rengi (Arkadaş Mor / Engelli Kırmızı / Diğer Turkuaz)"
                }
            },
            parentheses: { description: "Kullanıcı adını parantez içinde göster: (@kullanici)." }
        }
    },
    VoiceActivityLog: {
        name: "Ses Günlüğü",
        description: "Ses kanallarındaki giriş, çıkış, susturma, kamera ve yayın hareketlerini kaydeder; hızlı gir-çık trollerini işaretler.",
        settings: {
            trackScope: {
                description: "Hangi ses kanallarındaki hareketler kaydedilsin?",
                options: {
                    current: "Yalnızca bulunduğum ses kanalı (Önerilen)",
                    all: "Tüm görünür ses kanalları"
                }
            },
            logJoinLeave: { description: "Sese giriş, çıkış ve kanal değişimlerini kaydet." },
            logMuteDeaf: { description: "Mikrofon susturma ve sağırlaştırma değişimlerini kaydet." },
            logCameraStream: { description: "Kamera ve ekran paylaşımı (yayın) açma/kapatma değişimlerini kaydet." },
            trollThreshold: {
                description: "Hızlı giriş/çıkış (troll) uyarı eşiği (60 sn içinde).",
                options: {
                    3: "3 hareket (Önerilen)",
                    4: "4 hareket",
                    5: "5 hareket"
                }
            },
            showTopLeftButton: { description: "Sesteyken üst çubukta canlı 'Ses Günlüğü' butonunu göster." },
            retentionDays: {
                name: "Otomatik Eski Kayıt Temizliği",
                description: "Önceki günler/aylar birikmesin diye bu süreden eski ses günlüğü kayıtlarını otomatik siler.",
                options: {
                    1: "1 gün",
                    3: "3 gün",
                    7: "7 gün (Önerilen)",
                    30: "30 gün",
                    0: "Hiç silme (elle temizle)"
                }
            },
            drawerDefaultScope: {
                name: "Canlı Panel Varsayılan Görünümü",
                description: "Sesteyken açılan canlı Ses Günlüğü panelinde varsayılan olarak hangi zaman aralığı gösterilsin?",
                options: {
                    session: "Yalnızca bu ses oturumu (Önerilen)",
                    all: "Bu kanalın tüm kayıtlı günleri"
                }
            }
        }
    },
    VoiceFriendsTracker: {
        name: "Sesteki Arkadaşlar",
        description: "Üst çubukta sesli kanallarda aktif olan arkadaşlarının sayısını ve bulundukları odaları tek panelde gösterir.",
        settings: {
            showBadgeCount: { description: "Üst çubuk butonunda sesteki arkadaş sayısını göster." },
            showJoinButton: { description: "Kanallarda doğrudan 'Katıl' butonunu göster." }
        }
    },
    VoiceIndicators: {
        name: "Ses Göstergesi",
        description: "Sesli kanalda bulunan kullanıcıların yanında hoparlör simgesi gösterir; üzerine gelince kanalı ve kişileri listeler.",
        settings: {
            inChat: { description: "Sohbet mesajlarında seste olan kişilerin adının sonunda ses simgesi göster." },
            inMemberList: { description: "Üye listesinde seste olan kişilerin adının sonunda ses simgesi göster." },
            inDmList: { description: "DM listesinde seste olan kişilerin adının sonunda ses simgesi göster." },
            inProfile: { description: "Kullanıcı profillerinde seste olan kişilerin yanında ses simgesi göster." },
            inFriendsList: { description: "Arkadaşlar listesinde seste olan kişilerin satırında ses simgesi göster." }
        }
    },
    VoiceTimer: {
        name: "Ses Süresi Sayacı",
        description: "Sesli kanaldaki kullanıcıların ve kendinin ne kadar süredir seste olduğunu canlı olarak gösterir.",
        settings: {
            showSelf: { description: "Kendi ses süreni de göster." }
        }
    },
    VoiceVolumeMemory: {
        name: "Kişi Ses Hafızası",
        description: "Kişiler için ayarladığın özel ses seviyelerini hatırlar ve sesli kanala girdiğinde otomatik uygular.",
        settings: {
            autoApplyVolumes: { description: "Sese girdiğinde kayıtlı kişi ses seviyelerini otomatik uygula." },
            showNoteInChat: { description: "Sohbette kişisel notu olan kişilerin yanında not simgesi göster." },
            showNoteInMemberList: { description: "Üye listesinde kişisel notu olan kişilerin yanında not simgesi göster." },
            showNoteInProfile: { description: "Kullanıcı profilinde not ve kayıtlı ses simgesi göster." }
        }
    },
    WatchlistAlerts: {
        name: "Ses İzleme Listesi",
        description: "Sesli kanala girince içeride kimlerin olduğunu ve takip ettiğin kişiler sese katıldığında bildirim gösterir.",
        settings: {
            voice: { description: "Sesli kanala girince seste kimlerin olduğu ve odanın ne zamandır açık olduğuyla birlikte raporla." },
            voiceLeave: { description: "Sesli kanaldan çıkınca orada ne kadar kaldığını raporla." },
            stream: { description: "Yayın açınca raporla." },
            games: { description: "Bir oyuna başlayınca raporla." },
            online: { description: "Çevrimiçi olunca raporla." },
            users: { description: "İzlenen kullanıcılar." }
        }
    },
    AccountGuard: {
        name: "Hesap Koruması",
        description: "Tehlikeli indirmeleri, gizlenmiş dosyaları, SVG tuzaklarını, IP yakalayıcıları, oltalama alan adlarını, yüksek riskli OAuth2 bağlantılarını ve giden token sızıntılarını engelleyerek Discord hesabını korur.",
        settings: {
            blockDangerousDownloads: {
                name: "Tehlikeli indirmeleri engelle",
                description: "Tehlikeli çalıştırılabilir dosyalara, çift uzantılı sahte dosyalara ve harici SVG bağlantılarına tıklamaları engelle; şüpheli ek dosyaların altında uyarı göster."
            },
            blockIpGrabbersAndPhishing: {
                name: "IP yakalayıcı ve oltalama sitelerini engelle",
                description: "Bilinen IP yakalayıcı alan adlarına ve Discord veya Steam taklitçi oltalama alan adlarına tıklamaları engelle."
            },
            guardOAuthLinks: {
                name: "OAuth2 izinlerini denetle",
                description: "Yüksek riskli izinler isteyen Discord OAuth2 yetkilendirme bağlantılarını durdur ve istenen izinleri listele."
            },
            blockTokenLeak: {
                name: "Token sızıntısını engelle",
                description: "Discord hesap token'ı içeren giden mesajları gönderilmeden önce engelle."
            }
        }
    },
    BiggerStreamPreview: {
        name: "Büyük Yayın Önizlemesi",
        description: "Aktif bir canlı yayının önizlemesini yayına katılmadan sağ tık menüsüyle veya önizleme kartının üzerine gelerek tam boyutta büyütür.",
        settings: {
            showFloatingButton: {
                description: "Discord yayın önizleme kartının üzerine gelindiğinde büyütme düğmesi göster."
            },
            clickPreviewToEnlarge: {
                description: "Yayın önizleme görseline doğrudan tıklayınca yayına katılmak yerine önizlemeyi tam boyutta aç."
            }
        }
    },
    CustomSounds: {
        name: "Özel Sistem Sesleri",
        description: "Discord sistem seslerini kendi yüklediğin MP3, WAV veya OGG ses dosyalarıyla ve her ses için ayrı ses düzeyiyle değiştirir."
    },
    FriendsSince: {
        name: "Arkadaşlık Süresi",
        description: "Kullanıcı profillerinde arkadaşlık süresini, önbellekteki ortak sunucu sayısını ve hesap oluşturma tarihini gösterir.",
        settings: {
            showFriendsSince: {
                name: "Arkadaşlık Tarihini Göster",
                description: "Arkadaşlarının profilinde arkadaşlık başlangıç tarihini ve süresini göster."
            },
            showMutualServers: {
                name: "Ortak Sunucuları Göster",
                description: "Yerel olarak önbelleğe alınmış sunuculara göre ortak sunucu sayısını göster."
            },
            showAccountAge: {
                name: "Hesap Yaşını Göster",
                description: "Profillerde hesabın oluşturulma tarihini ve yaşını göster."
            }
        }
    },
    ImageZoom: {
        name: "Görsel Büyüteç",
        description: "Sohbet görsellerini, ekran görüntülerini, avatarları ve büyütülmüş medyaları gerçek zamanlı büyüteç merceği ve fare tekerleği yakınlaştırmasıyla ayrıntılı incelemeni sağlar.",
        settings: {
            triggerMode: {
                description: "Görsellerde büyüteç merceğinin nasıl etkinleştirileceğini seç.",
                options: {
                    "hold-or-shift": "Büyütülmüş görselde basılı tut veya Shift + üzerine gel",
                    "shift-only": "Yalnızca herhangi bir görselde Shift + üzerine gel",
                    "hold-lightbox": "Yalnızca büyütülmüş görselde sol tıkı basılı tut"
                }
            },
            defaultZoom: {
                description: "Fare tekerleği ile değiştirmeden önceki başlangıç yakınlaştırma oranı."
            },
            lensSize: {
                description: "Büyüteç merceğinin piksel cinsinden çapı veya kenar uzunluğu."
            },
            lensShape: {
                description: "Büyüteç merceğinin görünüm şekli.",
                options: {
                    circle: "Daire",
                    square: "Yuvarlatılmış Kare"
                }
            }
        }
    },
    QuickStatusPresets: {
        name: "Hızlı Durum Ön Ayarları",
        description: "Üst çubuğa tek tıkla çevrimiçi durumunu ve özel durum metnini değiştiren özelleştirilebilir ön ayar menüsü ekler."
    },
    QuickTranslate: {
        name: "Hızlı Çeviri",
        description: "Sohbet mesajlarını tek tıkla mesaj altında satır içi çevirir ve sohbet çubuğundan taslak mesajını doğrudan hedef dile çevirmeni sağlar.",
        settings: {
            incomingTargetLang: {
                description: "Gelen sohbet mesajları çevrilirken kullanılacak hedef dil.",
                options: {
                    "auto-ewog": "Ewog dilini kullan (EN / TR)",
                    en: "İngilizce (EN)",
                    tr: "Türkçe (TR)",
                    de: "Almanca (DE)",
                    fr: "Fransızca (FR)",
                    es: "İspanyolca (ES)",
                    ru: "Rusça (RU)",
                    ja: "Japonca (JA)"
                }
            },
            outgoingTargetLang: {
                description: "Sohbet çubuğundaki düğme ile taslak mesajını çevirirken kullanılacak hedef dil.",
                options: {
                    en: "İngilizce (EN)",
                    tr: "Türkçe (TR)",
                    de: "Almanca (DE)",
                    fr: "Fransızca (FR)",
                    es: "İspanyolca (ES)"
                }
            },
            showChatBarButton: {
                description: "Mevcut taslağını tek tıkla çevirmek için sohbet giriş çubuğunda hızlı çeviri düğmesi göster."
            }
        }
    },
    MessageBookmarks: {
        name: "Mesaj Yer İmleri",
        description: "Herhangi bir mesajı özel etiketler, canlı arama ve konuşmaya tek tıkla atlama desteğiyle yer imlerine kaydet."
    },
    MessageReminders: {
        name: "Mesaj Hatırlatmaları",
        description: "Herhangi bir mesaj için hızlı ön ayarlar veya özel süreyle yerel hatırlatmalar planlar; zamanı gelince bildirim gönderir ve Rapor Merkezi'ne kaydeder."
    },
    VoiceFollow: {
        name: "Ses Takipçisi",
        description: "Seçtiğin bir Discord kullanıcısını sağ tık veya Kullanıcı ID'si ile ses kanalları arasında otomatik takip eder; gecikme, rastgele sapma ve çıkış davranışını özelleştirmeni sağlar.",
        settings: {
            delaySeconds: { description: "Ses kanalına geçmeden önce beklenecek temel gecikme süresi (saniye)." },
            randomJitterSeconds: { description: "Temel gecikmenin üstüne eklenecek isteğe bağlı rastgele ek gecikme (0 ile N saniye arası)." },
            joinImmediately: { description: "Takibe başladığında kullanıcı zaten bir ses kanalındaysa gecikme sonrası hemen yanına katıl." },
            disconnectOnLeave: { description: "Takip edilen kullanıcı sesten tamamen ayrıldığında senin de ses bağlantını kes." },
            stopOnManualDisconnect: { description: "Sesten manuel olarak çıktığında takibi otomatik olarak durdur." },
            showToastFeedback: { description: "Takip başlatıldığında veya kanal değiştirildiğinde kısa bildirimler göster." }
        }
    },
    VoiceSlotWatcher: {
        name: "Ses Kanalı Yer Gözcüsü",
        description: "Dolu bir ses kanalına sağ tıklayıp yer açıldığı anda otomatik katılmanı veya bildirim almanı sağlar.",
        settings: {
            joinDelayMs: { description: "Boş yer açıldıktan sonra kanala katılmadan önce beklenecek gecikme (milisaniye)." },
            notifyOnly: { description: "Otomatik katılmak yerine yalnızca boş yer açıldığında bildirim göster." },
            retryIfTaken: { description: "Sen bağlanamadan yer başkası tarafından kapılırsa otomatik olarak beklemeye devam et." },
            desktopNotification: { description: "İzlenen ses kanalında boş yer açıldığında masaüstü bildirimi gönder." }
        }
    },
    UserIntel: {
        name: "Kullanıcı İnceleme",
        description: "Herhangi bir kullanıcıya sağ tıklayarak canlı profil rozetleri, ortak sunucular ve roller, ses/etkinlik durumu ve yerel geçmişi içeren ayrıntılı inceleme penceresini açar."
    },
    FriendsManager: {
        name: "Arkadaş Yöneticisi",
        description: "ReportsHub içine arkadaşlık süresi, ortak sunucular, canlı ses durumu, bekleyen/engellenen sekmeleri ve tek tıkla İzleme Listesi/VIP kontrolleri sunan aranabilir, sıralanabilir bir Arkadaş Yöneticisi panosu ekler."
    },
    VoiceNetLab: {
        name: "Ses Ağ Laboratuvarı",
        description: "Canlı RTT ping grafiği, paket kaybı, jitter, bit hızı, aktif kodekler, FPS ve bağlantı kalitesi değerlendirmesi sunan gerçek zamanlı WebRTC ses ve yayın tanı laboratuvarı."
    },
    EwogAutomations: {
        name: "Ewog Otomasyonları",
        description: "Ewog eklentilerini birbirine bağlayan görsel yerel Eğer-Bu-Olsa-Bunu-Yap otomasyon motoru (Oyun Modu kombosu, Gece Sessiz Modu, Ses tetikleyicileri ve İzleme Listesi uyarıları)."
    },
    ModCommandCenter: {
        name: "Moderasyon Komuta Merkezi",
        description: "Raporlar Merkezi içinde canlı Denetim Kaydı görüntüleyici, Sahte/Yan Hesap risk tarayıcı, baskın uyarıları ve Rol & Tehlikeli Yetki matrisi sunar.",
        settings: {
            watchSuspiciousJoins: {
                description: "Yönettiğin sunuculara katılan yüksek riskli yeni hesapları Raporlar Merkezi'ne kaydet."
            },
            newAccountThresholdDays: {
                description: "Bu gün sayısından daha yeni hesaplar yeni açılmış hesap olarak işaretlenir."
            },
            raidJoinBurstCount: {
                description: "60 saniye içinde Raporlar Merkezi'nde Baskın Uyarısı tetikleyecek yeni hesap katılım sayısı."
            }
        }
    },
    VoiceAudioDSP: {
        name: "Ses İşleme (DSP)",
        description: "Ani bağırmaları engelleyip kısık sesleri netleştiren gerçek zamanlı ses sınırlayıcı, seviye dengeleyici ve 3 bantlı ekolayzır sunar.",
        settings: {
            active: {
                name: "Gerçek Zamanlı DSP",
                description: "Gerçek zamanlı ses işleme (sınırlayıcı ve EQ) motorunu etkinleştir."
            },
            preset: {
                name: "Hazır Profil",
                description: "Ses dinamikleri ve 3 bantlı EQ için hazır profil seç.",
                options: {
                    balanced: "Dengeli Normalleştirici",
                    "anti-scream": "Çığlık Engelleyici",
                    clarity: "Konuşma Netliği",
                    warm: "Sıcak / Podcast",
                    custom: "Özel"
                }
            },
            limiterThreshold: {
                name: "Sınırlayıcı Eşiği",
                description: "Yüksek ses tepe noktalarının sınırlanmaya başlayacağı dB eşiği."
            },
            limiterRatio: {
                name: "Sıkıştırma Oranı",
                description: "Eşik değerini aşan seslere uygulanacak sıkıştırma oranı."
            },
            bassDb: {
                name: "Bas (120 Hz)",
                description: "120 Hz alçak raf ekolayzır kazancı (dB)."
            },
            midDb: {
                name: "Orta / Netlik (1.8 kHz)",
                description: "1800 Hz konuşma netliği tepe ekolayzır kazancı (dB)."
            },
            trebleDb: {
                name: "Tiz (6.5 kHz)",
                description: "6500 Hz yüksek raf ekolayzır kazancı (dB)."
            },
            makeupGain: {
                name: "Çıkış Kazancı",
                description: "Sınırlama sonrası çıkış kazanç çarpanı (güvenlik için en fazla 1.8×)."
            }
        }
    },
    CacheInspector: {
        name: "Depolama ve Önbellek Denetleyicisi",
        description: "IndexedDB eklenti depolamasını ve yerel disk klasörlerini (ekran kayıtları, albümler, duvar kağıtları, Chromium önbelleği) ReportsHub içinde görsel grafikler ve tek tıkla güvenli temizlikle inceler."
    },
    AffinityRadar: {
        name: "Yakınlık ve İlişki Radarı",
        description: "Discord'un iç etkileşim algoritmasından (DM, ses, sunucu ve genel puanlar) en yakın 25 kişiyi, en aktif sunucu/kanalları, ekli olmayan yüksek etkileşimli kişileri ve pasif arkadaşları gösterir."
    },
    DataPackageWrapped: {
        name: "Discord Veri Paketi (Wrapped)",
        description: "Discord'dan indirdiğin resmi package.zip dosyasını veya açılmış klasörü %100 yerel olarak tarayıp tüm zamanların en çok mesajlaşılan kişilerini, 24 saat/hafta ısı haritalarını, kelimeleri ve emojileri çıkarır."
    },
    ServerPulse: {
        name: "Sunucu Nabzı ve Oyun Lobisi",
        description: "Sunuculardaki canlı çevrimiçi/platform/boost dağılımını, en çok oynanan oyunları ve tüm arkadaşların + ortak sunucu üyeleri arasında şu an kimin hangi oyunu oynadığını tek ekranda gösterir."
    },
    ChatAnalytics: {
        name: "Sohbet ve DM Analitiği",
        description: "Seçilen herhangi bir DM veya kanalın mesaj geçmişini yerel olarak tarayıp yazışma oranı, ortalama cevap süresi, 24 saat ısı haritası, en sık emojiler ve en uzun seriyi çıkarır."
    },
    ServerChangelog: {
        name: "Sessiz Sunucu Değişiklik Günlüğü",
        description: "Üye olduğun sunuculardaki eklenen/silinen/değişen kanalları, rolleri, özel emojileri/çıkartmaları (önizleme ve indirme ile) ve sunucu ikon/afiş değişimlerini yerel olarak kaydeder."
    },
    VoiceSessionStats: {
        name: "Ses Konuşma Süresi Analitiği",
        description: "Sesli kanallarda her katılımcının gerçek konuşma süresini, konuşma sayısını, susturma süresini ve sessiz izleyicileri canlı olarak ölçer ve çağrı geçmişini kaydeder."
    },
    NitroBoostTracker: {
        name: "Nitro, Boost ve Hediye Panosu",
        description: "Aktif Nitro aboneliğini, tüm sunucu takviyelerini, sonraki boost rozetine kalan gün sayacını, takviye taşıma bekleme süresini, hediye envanterini ve harcama özetini gösterir."
    },
    ActivityHistory: {
        name: "Oyun ve Spotify Geçmişi",
        description: "Senin ve arkadaşlarının oynadığı oyunları ve dinlediği Spotify sanatçılarını yerel olarak kaydedip haftalık/aylık oyun süresi grafikleri ve arkadaşlarla müzik zevki uyumu (%) çıkarır."
    },
    QuickKeybinds: {
        name: "Hızlı Kısayol Atama",
        description: "Kendini susturma, sağırlaştırma, kamera açma/kapama, sesten çıkma, Bas-Konuş, Krisp gürültü engelleme, Yayın Gizliliği ve Ewog panelleri için özel global veya uygulama içi kısayollar atar.",
        settings: {
            enableGlobalShortcuts: {
                name: "Global Kısayolları Etkinleştir",
                description: "Kısayolların oyundayken veya Discord simge durumundayken bile çalışması için işletim sistemine kaydet."
            },
            showFeedbackToast: {
                name: "Kısayol Bildirimlerini Göster",
                description: "Bir kısayol tetiklendiğinde (susturma, sağırlaştırma, kamera vb.) kısa durum bildirimi göster."
            }
        }
    },
    AudioVisualizer: {
        name: "Ses Dalga Görselleştirici",
        description: "Çalan müzik veya videonun gerçek ses frekanslarına göre uygulama kenarlarında, alt sunucu dock'unda, müzik kartında ve Aurora arka planında canlı dalga animasyonları oluşturur.",
        settings: {
            active: {
                name: "Görselleştirici Etkin",
                description: "Canlı ses dalga animasyonlarını aç veya kapat (üst çubuktan da tek tıkla açılıp kapatılabilir)."
            },
            captureMode: {
                name: "Ses Yakalama Modu",
                description: "Ses seviyelerinin nasıl yakalanacağını seç.",
                options: {
                    auto: "Otomatik (Gerçek Sistem Sesi → Ritmik Yedek)",
                    system: "Yalnızca Gerçek Sistem Sesi (FFT)",
                    rhythmic: "Yumuşak Ritmik Mod (Ses yakalamasız)"
                }
            },
            audioFocus: {
                name: "Akıllı Ses Odağı",
                description: "Akıllı Odak, müzik/video çalarken doğrudan o uygulamaya kilitlenir (Linux'ta Discord sesini dışarıda bırakır); müzik kapalıyken sesli sohbette konuşan kişilere otomatik odaklanır.",
                options: {
                    smart: "Akıllı Odak (Müzik Çalarken Müzik → Boşta Sesli Sohbet)",
                    music: "Yalnızca Müzik / Medya (Sesli Sohbeti Yok Say)",
                    all: "Tüm Sistem Sesi (Hepsi Birlikte)"
                }
            },
            visualStyle: {
                name: "Animasyon Stili",
                description: "Uygulama kenarları, alt dock ve müzik kartı için animasyon stilini seç.",
                options: {
                    wave: "Akıcı Neon Dalga + Kenar Işığı",
                    pixel: "Piksel LED Blokları + Tepe Noktaları",
                    bars: "İnce Frekans Çubukları (Equalizer)",
                    pulse: "Neon Kenar Nabzı + Kıvılcımlar",
                    ambient: "Yumuşak AmbiLight Kenar Parıltısı"
                }
            },
            colorMode: {
                name: "Renk Paleti",
                description: "Animasyonlarda kullanılacak renk paletini seç (arka plan rengiyle otomatik eşleştirebilir veya Özel Renkler seçebilirsin).",
                options: {
                    theme: "Tema / Bukalemun Rengine Uyumlu",
                    background: "Arka Plan / Duvar Kâğıdı Rengine Uyumlu",
                    custom: "Özel Renkler (Renk 1 → Renk 2)",
                    aurora: "Aurora Gradyanı (Mor → Camgöbeği → Pembe)",
                    cyber: "Siber Neon (Kırmızı → Mor → Camgöbeği)",
                    ember: "Kor Alevi (Altın → Turuncu → Kırmızı)",
                    matrix: "Matrix Yeşili (Neon Yeşil → Turkuaz)",
                    rainbow: "Dinamik Gökkuşağı Spektrumu"
                }
            },
            customColorPrimary: {
                name: "Özel Birincil Renk (Hex)",
                description: "Renk Paleti 'Özel Renkler' seçiliyken kullanılacak başlangıç rengi (ör. #a855f7)."
            },
            customColorSecondary: {
                name: "Özel İkincil Renk (Hex)",
                description: "Renk Paleti 'Özel Renkler' seçiliyken kullanılacak bitiş rengi (ör. #38bdf8)."
            },
            sizeScale: {
                name: "Boyut ve Kapladığı Alan (%)",
                description: "Dalga, piksel ve çubukların yüksekliğini/genişliğini istediğin kadar küçült (%25) veya büyüt (%180)."
            },
            edgeSpread: {
                name: "Kenar Parıltı Yayılımı (%)",
                description: "Kenar ve dock çevresindeki yumuşak parıltının içeri yayılma alanı (%0 = yalnızca net dalga/piksel, sıfır sis)."
            },
            sensitivity: {
                name: "Ses Hassasiyeti",
                description: "Dalgaların düşük/yüksek ses seviyelerine tepki çarpanı."
            },
            intensity: {
                name: "Parlaklık ve Opaklık (%)",
                description: "Kenar ışığı ve dalgaların görünürlük yoğunluğu."
            },
            frameRate: {
                name: "Kare Hızı (FPS)",
                description: "Hedef animasyon kare hızı. Düşük FPS işlemci ve GPU kullanımını daha da azaltır.",
                options: {
                    20: "20 FPS (Eko)",
                    24: "24 FPS (Dengeli)",
                    30: "30 FPS (Akıcı)"
                }
            },
            showEdgeGlow: {
                name: "Uygulama Kenarlarında Göster",
                description: "Discord penceresinin kenarlarında müziğe duyarlı dalga ve kenar parıltısı göster."
            },
            showDockWaves: {
                name: "Alt Sunucu Dock'unda Göster",
                description: "Alt sunucu dock'unun çevresinde bas parıltısı ve simetrik dalgalar göster."
            },
            showPlayerBars: {
                name: "Müzik Kartı İçinde Göster",
                description: "Sol alttaki müzik oynatıcı kartının alt kenarında canlı frekans dalgaları göster."
            },
            syncAuroraShader: {
                name: "Aurora Arka Planına Bas Bağla",
                description: "CustomBackground'daki WebGL Aurora kuzey ışıklarını müziğin basına göre canlı dalgalandır."
            },
            pauseInGames: {
                name: "Oyunda / LiteMode'da Otomatik Duraklat",
                description: "Bir oyun çalışırken veya LiteMode aktifken ses yakalamayı ve animasyonları %0 yük için duraklat."
            },
            pauseOnStream: {
                name: "Yayındayken Otomatik Duraklat",
                description: "Ekran paylaşımı yaparken veya canlı yayın izlerken ses yakalamayı ve animasyonları duraklat."
            }
        }
    },
    CustomRPC: {
        name: "Özel Zengin Durum (Custom RPC)",
        description: "Profilinde İzliyor, Oynuyor, Dinliyor, Yayın Yapıyor veya Yarışıyor türünde özel aktivite; dev geçmiş saat sayacı, harici görsel URL'si, özel butonlar, hazır şablonlar ve canlı önizleme ile zengin durum ayarla.",
        settings: {
            studio: {
                name: "Özel Zengin Durum Stüdyosu",
                description: "Canlı önizleme, tek tıkla dev sayaç şablonları ve kayıtlı profillerle özel durumunu düzenle."
            }
        }
    }
};
