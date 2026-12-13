import { t } from "@api/EwogI18n";
import { findByProps, findByPropsLazy, proxyLazyWebpack } from "@webpack";
import { Flux, FluxDispatcher } from "@webpack/common";

export interface SpotifyTrack {
    id: string;
    name: string;
    duration: number;
    isLocal: boolean;
    album: {
        id: string;
        name: string;
        image?: {
            height: number;
            width: number;
            url: string;
        };
    };
    artists: {
        id: string;
        href?: string;
        name: string;
        type?: string;
        uri?: string;
    }[];
}

export interface SpotifyDevice {
    id: string;
    is_active: boolean;
    name?: string;
}

export type SpotifyRepeat = "off" | "track" | "context";

interface SpotifyPlayerStateEvent {
    accountId: string;
    track: SpotifyTrack | null;
    volumePercent: number;
    isPlaying: boolean;
    repeat: boolean;
    position: number;
    context?: unknown;
    device?: SpotifyDevice;
    actual_repeat?: SpotifyRepeat;
    shuffle?: boolean;
}

export interface SpotifyPlaylistItem {
    id: string;
    name: string;
    uri: string;
    imageUrl: string;
    trackCount: number;
    owner: string;
    url: string;
}

export type SpotifyPlaylistResult =
    | { ok: true; items: SpotifyPlaylistItem[]; }
    | { ok: false; error: string; status?: number; };

const SPOTIFY_API_BASE = "https://api.spotify.com/v1/me";
const CONTEXT_URI_RE = /^spotify:(playlist|album|artist|show|collection):[A-Za-z0-9]+$/;

export function parseSpotifyContextInput(raw: string): { uri: string; url: string; fallbackName: string; } | null {
    const trimmed = raw.trim();
    if (!trimmed) return null;

    if (CONTEXT_URI_RE.test(trimmed)) {
        const [, kind, id] = trimmed.split(":");
        const kindLabel = kind === "album"
            ? t("Album", "Albüm")
            : kind === "artist"
                ? t("Artist", "Sanatçı")
                : t("Playlist", "Çalma Listesi");
        return {
            uri: trimmed,
            url: `https://open.spotify.com/${kind}/${id}`,
            fallbackName: `${kindLabel} (${id.slice(0, 6)})`
        };
    }

    try {
        const parsed = new URL(trimmed);
        if (!parsed.hostname.endsWith("spotify.com")) return null;
        const parts = parsed.pathname.split("/").filter(Boolean);
        // Handle optional locale prefix like /intl-tr/playlist/<id>
        const kindIdx = parts.findIndex(p => p === "playlist" || p === "album" || p === "artist" || p === "show");
        if (kindIdx === -1 || !parts[kindIdx + 1]) return null;
        const kind = parts[kindIdx];
        const id = parts[kindIdx + 1].replace(/[^A-Za-z0-9]/g, "");
        if (!id) return null;
        const kindLabel = kind === "album"
            ? t("Album", "Albüm")
            : kind === "artist"
                ? t("Artist", "Sanatçı")
                : t("Playlist", "Çalma Listesi");
        return {
            uri: `spotify:${kind}:${id}`,
            url: `https://open.spotify.com/${kind}/${id}`,
            fallbackName: `${kindLabel} (${id.slice(0, 6)})`
        };
    } catch {
        return null;
    }
}

export const SpotifyStore = proxyLazyWebpack(() => {
    const { Store } = Flux;

    const SpotifySocket = findByProps("getActiveSocketAndDevice");
    const SpotifyAPI = findByPropsLazy("vcSpotifyMarker");

    class EwogSpotifyStore extends Store {
        public mPosition = 0;
        public _start = 0;

        public track: SpotifyTrack | null = null;
        public device: SpotifyDevice | null = null;
        public isPlaying = false;
        public repeat: SpotifyRepeat = "off";
        public shuffle = false;
        public volume = 100;
        public isSettingPosition = false;

        public get position(): number {
            let pos = this.mPosition;
            if (this.isPlaying) {
                pos += Date.now() - this._start;
            }
            if (this.track?.duration && pos > this.track.duration) {
                pos = this.track.duration;
            }
            return Math.max(0, pos);
        }

        public set position(p: number) {
            this.mPosition = Math.max(0, p);
            this._start = Date.now();
        }

        public hasActiveSession(): boolean {
            const active = this._getSocket();
            return Boolean(active?.accountId && active?.accessToken);
        }

        public openExternal(url: string) {
            if (!url) return;
            EwogNative.native.openExternal(url);
        }

        public playPause() {
            return this.setPlaying(!this.isPlaying);
        }

        public setPlaying(playing: boolean) {
            return this._req("put", playing ? "/player/play" : "/player/pause").then(() => {
                this.isPlaying = playing;
                this.position = this.position;
                this.emitChange();
            }).catch(() => {});
        }

        public prev() {
            return this._req("post", "/player/previous").catch(() => {});
        }

        public next() {
            return this._req("post", "/player/next").catch(() => {});
        }

        public setVolume(percent: number) {
            const clamped = Math.max(0, Math.min(100, Math.round(percent)));
            return this._req("put", "/player/volume", {
                query: { volume_percent: clamped }
            }).then(() => {
                this.volume = clamped;
                this.emitChange();
            }).catch(() => {});
        }

        public setRepeat(state: SpotifyRepeat) {
            return this._req("put", "/player/repeat", {
                query: { state }
            }).then(() => {
                this.repeat = state;
                this.emitChange();
            }).catch(() => {});
        }

        public setShuffle(state: boolean) {
            return this._req("put", "/player/shuffle", {
                query: { state }
            }).then(() => {
                this.shuffle = state;
                this.emitChange();
            }).catch(() => {});
        }

        public seek(ms: number) {
            if (this.isSettingPosition) return Promise.resolve();
            const target = Math.max(0, Math.round(ms));
            this.isSettingPosition = true;
            this.position = target;
            this.emitChange();

            return this._req("put", "/player/seek", {
                query: { position_ms: target }
            }).finally(() => {
                this.isSettingPosition = false;
            }).catch(() => {});
        }

        public async getPlaylists(): Promise<SpotifyPlaylistResult> {
            const socket = this._getSocket();
            if (!socket) {
                return { ok: false, error: t("No active Spotify session connected to Discord.", "Discord'a bağlı aktif bir Spotify oturumu bulunamadı.") };
            }

            try {
                const res = await SpotifyAPI.get(socket.accountId, socket.accessToken, {
                    url: `${SPOTIFY_API_BASE}/playlists`,
                    query: { limit: 30 }
                });
                const rawItems = res?.body?.items ?? res?.items;
                if (!Array.isArray(rawItems)) {
                    return { ok: true, items: [] };
                }

                const items: SpotifyPlaylistItem[] = [];
                for (const item of rawItems) {
                    if (!item || typeof item !== "object" || typeof item.uri !== "string") continue;
                    const images = Array.isArray(item.images) ? item.images : [];
                    const bestImg = images[images.length - 1]?.url || images[0]?.url || "";
                    items.push({
                        id: String(item.id ?? item.uri),
                        name: String(item.name || t("Untitled Playlist", "Adsız Liste")),
                        uri: item.uri,
                        imageUrl: typeof bestImg === "string" ? bestImg : "",
                        trackCount: typeof item.tracks?.total === "number" ? item.tracks.total : 0,
                        owner: typeof item.owner?.display_name === "string" ? item.owner.display_name : "",
                        url: typeof item.external_urls?.spotify === "string"
                            ? item.external_urls.spotify
                            : `https://open.spotify.com/playlist/${item.id}`
                    });
                }

                return { ok: true, items };
            } catch (err: unknown) {
                const e = err as { status?: number; statusCode?: number; body?: { error?: { status?: number; }; }; } | null;
                const status = e?.status ?? e?.statusCode ?? e?.body?.error?.status;
                if (status === 401 || status === 403) {
                    return {
                        ok: false,
                        status,
                        error: t(
                            "Discord's Spotify connection does not have permission to read playlists. Pin your favorite playlists below for one-click playback.",
                            "Discord'un Spotify bağlantısı çalma listelerini okuma iznine sahip değil. Favori listelerini aşağıdan sabitleyerek tek tıkla başlatabilirsin."
                        )
                    };
                }
                return {
                    ok: false,
                    status: typeof status === "number" ? status : undefined,
                    error: t("Could not load Spotify playlists right now.", "Spotify çalma listeleri şu anda alınamadı.")
                };
            }
        }

        public async playPlaylist(contextUri: string): Promise<{ ok: boolean; error?: string; }> {
            if (!CONTEXT_URI_RE.test(contextUri)) {
                return { ok: false, error: t("Invalid Spotify link.", "Geçersiz Spotify bağlantısı.") };
            }
            const socket = this._getSocket();
            if (!socket) {
                return { ok: false, error: t("No active Spotify session found.", "Aktif Spotify oturumu bulunamadı.") };
            }

            try {
                const data: Record<string, unknown> = {
                    url: `${SPOTIFY_API_BASE}/player/play`,
                    body: { context_uri: contextUri }
                };
                if (this.device?.is_active && this.device.id) {
                    data.query = { device_id: this.device.id };
                }
                await SpotifyAPI.put(socket.accountId, socket.accessToken, data);
                return { ok: true };
            } catch (err: unknown) {
                const e = err as { status?: number; statusCode?: number; } | null;
                const status = e?.status ?? e?.statusCode;
                if (status === 404) {
                    return { ok: false, error: t("No active Spotify device found. Open Spotify and try again.", "Aktif Spotify cihazı bulunamadı. Spotify'ı açıp tekrar dene.") };
                }
                if (status === 403) {
                    return { ok: false, error: t("This action requires Spotify Premium or an active device.", "Bu işlem Spotify Premium veya aktif cihaz gerektiriyor.") };
                }
                return { ok: false, error: t("Could not start playlist.", "Çalma listesi başlatılamadı.") };
            }
        }

        private _getSocket(): { accountId: string; accessToken: string; } | null {
            const pair = SpotifySocket?.getActiveSocketAndDevice?.();
            const socket = pair?.socket;
            if (!socket?.accountId || !socket?.accessToken) return null;
            return socket;
        }

        private _req(method: "post" | "get" | "put", route: string, data: Record<string, any> = {}) {
            const socket = this._getSocket();
            if (!socket) return Promise.reject(new Error("No active Spotify socket"));
            if (this.device?.is_active && this.device.id) {
                data.query = { ...(data.query ?? {}), device_id: this.device.id };
            }
            return SpotifyAPI[method](socket.accountId, socket.accessToken, {
                url: SPOTIFY_API_BASE + route,
                ...data
            });
        }
    }

    const store = new EwogSpotifyStore(FluxDispatcher, {
        SPOTIFY_PLAYER_STATE(e: SpotifyPlayerStateEvent) {
            store.track = e.track ?? null;
            store.device = e.device ?? store.device;
            store.isPlaying = e.isPlaying ?? false;
            if (typeof e.volumePercent === "number") store.volume = e.volumePercent;
            store.repeat = e.actual_repeat || (e.repeat ? "context" : "off");
            store.shuffle = e.shuffle ?? false;
            store.position = e.position ?? 0;
            store.isSettingPosition = false;
            store.emitChange();
        },
        SPOTIFY_SET_DEVICES({ devices }: { devices: SpotifyDevice[]; }) {
            store.device = devices?.find(d => d.is_active) ?? devices?.[0] ?? null;
            store.emitChange();
        }
    });

    return store;
});
