export const enum IpcEvents {
    INIT_FILE_WATCHERS = "EwogInitFileWatchers",
    QUICK_CSS_UPDATE = "EwogQuickCssUpdate",
    OPEN_QUICKCSS = "EwogOpenQuickCss",
    GET_QUICK_CSS = "EwogGetQuickCss",
    SET_QUICK_CSS = "EwogSetQuickCss",
    UPLOAD_THEME = "EwogUploadTheme",
    DELETE_THEME = "EwogDeleteTheme",
    GET_THEMES_LIST = "EwogGetThemesList",
    GET_THEME_DATA = "EwogGetThemeData",
    GET_THEME_SYSTEM_VALUES = "EwogGetThemeSystemValues",
    GET_SETTINGS_DIR = "EwogGetSettingsDir",
    GET_SETTINGS = "EwogGetSettings",
    SET_SETTINGS = "EwogSetSettings",
    THEME_UPDATE = "EwogThemeUpdate",
    OPEN_EXTERNAL = "EwogOpenExternal",

    UPDATER_LIST_UPDATES = "EwogListUpdates",
    UPDATER_GET_REPO = "EwogGetRepo",
    UPDATER_FETCH_UPDATE = "EwogFetchUpdate",
    UPDATER_APPLY_UPDATE = "EwogApplyUpdate",

    OPEN_MONACO_EDITOR = "EwogOpenMonacoEditor",
    GET_MONACO_THEME = "EwogGetMonacoTheme",

    GET_PLUGIN_IPC_METHOD_MAP = "EwogGetPluginIpcMethodMap",

    CSP_IS_DOMAIN_ALLOWED = "EwogCspIsDomainAllowed",
    CSP_REMOVE_OVERRIDE = "EwogCspRemoveOverride",
    CSP_REQUEST_ADD_OVERRIDE = "EwogCspRequestAddOverride",

    OPEN_THEMES_FOLDER = "EwogOpenThemesFolder",
    OPEN_SETTINGS_FOLDER = "EwogOpenSettingsFolder",
    GET_RENDERER_CSS = "EwogGetRendererCss",
    RENDERER_CSS_UPDATE = "EwogRendererCssUpdate",
    PRELOAD_GET_RENDERER_JS = "EwogPreloadGetRendererJs",

    SUPPORTS_WINDOWS_MATERIAL = "EwogSupportsWindowsMaterial",
}
