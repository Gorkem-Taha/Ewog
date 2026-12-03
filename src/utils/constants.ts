export const REACT_GLOBAL = "Ewog.Webpack.Common.React";

// Ewog
export const VC_SUPPORT_CHANNEL_ID = "1026515880080842772";
export const VC_GUILD_ID = "1015060230222131221";
export const VENBOT_USER_ID = "1017176847865352332";
export const VC_DONOR_ROLE_ID = "1042507929485586532";
export const VC_CONTRIB_ROLE_ID = "1026534353167208489";
export const VC_REGULAR_ROLE_ID = "1026504932959977532";
export const VC_SUPPORT_CATEGORY_ID = "1108135649699180705";
export const VC_KNOWN_ISSUES_CHANNEL_ID = "1257025907625951423";
export const VESKTOP_SUPPORT_CHANNEL_ID = "1345457031426871417";
export const VC_SUPPORT_CHANNEL_IDS = [VC_SUPPORT_CHANNEL_ID, VESKTOP_SUPPORT_CHANNEL_ID];

const platform = navigator.platform.toLowerCase();
export const IS_WINDOWS = platform.startsWith("win");
export const IS_MAC = platform.startsWith("mac");
export const IS_LINUX = platform.startsWith("linux");
// https://developer.mozilla.org/en-US/docs/Web/HTTP/Browser_detection_using_the_user_agent#mobile_tablet_or_desktop
// "In summary, we recommend looking for the string Mobi anywhere in the User Agent to detect a mobile device."
export const IS_MOBILE = navigator.userAgent.includes("Mobi");

export interface Dev {
    name: string;
    id: bigint;
    badge?: boolean;
}

/**
 * If you made a plugin or substantial contribution, add yourself here.
 * This object is used for the plugin author list, as well as to add a contributor badge to your profile.
 * If you wish to stay fully anonymous, feel free to set ID to 0n.
 * If you are fine with attribution but don't want the badge, add badge: false
 */
export const Devs = /* #__PURE__*/ Object.freeze({
    Ven: {
        name: "V",
        id: 343383572805058560n
    },
    Arjix: {
        name: "ArjixWasTaken",
        id: 674710789138939916n,
        badge: false
    },
    Cyn: {
        name: "Cynosphere",
        id: 150745989836308480n
    },
    Megu: {
        name: "Megumin",
        id: 545581357812678656n
    },
    Nuckyz: {
        name: "Nuckyz",
        id: 235834946571337729n
    },
    kemo: {
        name: "kemo",
        id: 715746190813298788n
    },
    KingFish: {
        name: "King Fish",
        id: 499400512559382538n
    },
    TheSun: {
        name: "sunnie",
        id: 406028027768733696n
    },
    hunt: {
        name: "hunt-g",
        id: 222800179697287168n
    },
    Arrow: {
        name: "arrow",
        id: 958158495302176778n
    },
    Kyuuhachi: {
        name: "Kyuuhachi",
        id: 236588665420251137n
    },
    sadan: {
        name: "sadan",
        id: 521819891141967883n
    },
    thororen: {
        name: "thororen",
        id: 848339671629299742n
    },
    prism: {
        name: "prism",
        id: 390884143749136386n
    },
    kaxtusik: {
        name: "kaxtusik",
        id: 549599621056561152n
    },
    Cramber: {
        name: "Cramber",
        id: 342564015974907914n
    }
} satisfies Record<string, Dev>);

export const EwogDevs = /* #__PURE__*/ Object.freeze({
    OWog: {
        name: "OWog",
        id: 503164543405522964n
    },
    Etorix: {
        name: "Etorix",
        id: 94597845868355584n
    },
    benjii: {
        name: "Benjii",
        id: 463702169443368970n
    }
} satisfies Record<string, Dev>);

// iife so #__PURE__ works correctly
export const DevsById = /* #__PURE__*/ (() =>
    Object.freeze(Object.fromEntries(
        Object.entries(Devs)
            .filter(d => d[1].id !== 0n)
            .map(([_, v]) => [v.id, v] as const)
    ))
)() as Record<string, Dev>;

export const EwogDevsById = /* #__PURE__*/ (() =>
    Object.freeze(Object.fromEntries(
        Object.entries(EwogDevs)
            .filter(d => d[1].id !== 0n)
            .map(([_, v]) => [v.id, v] as const)
    ))
)() as Record<string, Dev>;
